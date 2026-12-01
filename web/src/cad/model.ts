// The drawing of one project in the browser: its layers, the user's layer state, and (Task 5+) its entities.
// Changes come from the server (requests and live messages); listeners redraw.
import { api, type Entity, type EntityType, type Layer, type StepResult } from '../api';
import { getPref, setPref } from '../prefs';
import { EntitySet } from './entityset';
import { normalizeLayerState, type LayerState } from './layerstate';
import type { Change } from './commands';

type Listener = () => void;

export class CadModel {
  readonly projectId: number;
  layers: Layer[] = [];
  private set = new EntitySet<Entity>();
  state: LayerState = { current: 0, off: [], locked: [] };
  private listeners = new Set<Listener>();
  private readonly prefKey: string;

  constructor(projectId: number) {
    this.projectId = projectId;
    this.prefKey = `layers-${projectId}`;
  }

  async load() {
    const [layers, entities] = await Promise.all([api.layers(this.projectId), api.entities(this.projectId)]);
    this.layers = layers;
    this.state = normalizeLayerState(getPref(this.prefKey), this.layers);
    this.set.replaceAll(entities);
    this.recount();
    this.emit();
  }

  /** The objects again from the server (after a big change: an import or its undo). */
  async reloadEntities() {
    this.set.replaceAll(await api.entities(this.projectId));
    this.recount();
    this.emit();
  }

  /** The objects by id (read only: changes go through upsertEntities / removeEntities). */
  get entities(): ReadonlyMap<number, Entity> { return this.set.all; }

  onChange(fn: Listener) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  protected emit() { for (const fn of this.listeners) fn(); }

  layer(id: number) { return this.layers.find((l) => l.id === id); }
  currentLayerId() { return this.state.current; }
  currentLayer() { return this.layer(this.state.current); }
  isVisible(layerId: number) { return !this.state.off.includes(layerId); }
  isLocked(layerId: number) { return this.state.locked.includes(layerId); }

  private saveState() {
    this.state = normalizeLayerState(this.state, this.layers);
    this.set.visibilityChanged();
    setPref(this.prefKey, this.state);
    this.emit();
  }

  setCurrent(id: number) {
    this.state.current = id;
    // Drawing on a hidden layer would look like nothing happened.
    this.state.off = this.state.off.filter((x) => x !== id);
    this.saveState();
  }
  toggleOn(id: number) {
    if (id === this.state.current && this.isVisible(id)) return; // the current layer stays on
    this.state.off = this.isVisible(id) ? [...this.state.off, id] : this.state.off.filter((x) => x !== id);
    this.saveState();
  }
  toggleLock(id: number) {
    this.state.locked = this.isLocked(id) ? this.state.locked.filter((x) => x !== id) : [...this.state.locked, id];
    this.saveState();
  }

  /** A layer created, changed or deleted (here or by someone else, via the live connection). */
  upsertLayer(layer: Layer) {
    const i = this.layers.findIndex((l) => l.id === layer.id);
    if (i >= 0) this.layers[i] = layer; else this.layers.push(layer);
    this.sortLayers();
    this.emit();
  }
  removeLayer(id: number) {
    this.layers = this.layers.filter((l) => l.id !== id);
    this.saveState();
  }
  // ---- drawing ------------------------------------------------------------------------------
  /** Entities on layers that are switched on (worked out once per change; do not modify the array). */
  visibleEntities(): Entity[] { return this.set.visible((id) => this.isVisible(id)); }

  upsertEntity(e: Entity) { this.upsertEntities([e]); }
  /** New or changed objects: one count and one change for all of them (a late, older version is ignored). */
  upsertEntities(list: Entity[]) {
    if (!this.set.upsert(list)) return;
    this.recount();
    this.emit();
  }
  removeEntity(id: number) { this.removeEntities([id]); }
  removeEntities(ids: Iterable<number>) {
    if (!this.set.remove(ids)) return;
    this.recount();
    this.emit();
  }
  /** Layer object counts follow the entities this browser knows (workers: their own). */
  private recount() {
    const n = this.set.counts();
    for (const l of this.layers) l.count = n.get(l.id) ?? 0;
  }

  /** Save a finished object on the current layer. */
  async create(type: EntityType, geometry: unknown, props?: unknown): Promise<Entity> {
    const e = await api.createEntity(this.projectId, { layerId: this.state.current, type, geometry, props });
    this.upsertEntity(e);
    return e;
  }

  /** Save several objects on the current layer in one go (one undo step). */
  async createMany(items: { type: EntityType; geometry: unknown; props?: unknown }[]): Promise<Entity[]> {
    const made = await api.createEntities(this.projectId, items.map((i) => ({ layerId: this.state.current, ...i })));
    this.upsertEntities(made);
    return made;
  }

  /** Save changed shapes together (a moved vertex and the points on it; one undo step). They show at once; if the
   *  server refuses (someone changed one meanwhile), they go back and the error is thrown. */
  async updateMany(changes: { entity: Entity; geometry: Entity['geometry'] }[]): Promise<Entity[]> {
    this.upsertEntities(changes.map((c) => ({ ...c.entity, geometry: c.geometry })));
    try {
      const saved = await api.updateEntities(this.projectId, changes.map((c) => ({ id: c.entity.id, version: c.entity.version, geometry: c.geometry })));
      this.upsertEntities(saved);
      return saved;
    } catch (err) {
      this.upsertEntities(changes.filter((c) => this.entities.get(c.entity.id)?.version === c.entity.version).map((c) => c.entity));
      throw err;
    }
  }

  /** Move objects to another layer (Properties; one undo step). Shown at once; put back if the server refuses. */
  changeLayer(list: Entity[], layerId: number) {
    return this.changeMany(list, (e) => ({ ...e, layerId }), (e) => ({ id: e.id, version: e.version, layerId }));
  }

  /** Give points a new code (Properties; one undo step); their numbers stay. */
  changeCode(points: Entity[], code: string) {
    const props = (e: Entity) => ({ ...(e.props.number != null ? { number: e.props.number } : {}), ...(code ? { code } : {}) });
    return this.changeMany(points, (e) => ({ ...e, props: props(e) }), (e) => ({ id: e.id, version: e.version, props: code ? { code } : {} }));
  }

  private async changeMany(list: Entity[], local: (e: Entity) => Entity, item: (e: Entity) => Parameters<typeof api.updateEntities>[1][number]): Promise<Entity[]> {
    this.upsertEntities(list.map(local));
    try {
      const saved = await api.updateEntities(this.projectId, list.map(item));
      this.upsertEntities(saved);
      return saved;
    } catch (err) {
      this.upsertEntities(list.filter((e) => this.entities.get(e.id)?.version === e.version));
      throw err;
    }
  }

  /** Save a modify command's result (one request, one undo step). */
  async apply(ch: Change) {
    const r = await api.applyEntities(this.projectId, {
      create: ch.create,
      update: ch.update.map((u) => ({ id: u.entity.id, version: u.entity.version, geometry: u.geometry, layerId: u.layerId, props: u.props })),
      delete: ch.delete,
    });
    this.upsertEntities([...r.created, ...r.updated]);
    this.removeEntities(r.deleted);
    return r;
  }

  /** Delete objects (one undo step). */
  async deleteMany(ids: number[]) {
    const r = await api.deleteEntities(this.projectId, ids);
    this.removeEntities(r.deleted);
  }

  async undo() { this.applyStep(await api.undo(this.projectId)); }
  async redo() { this.applyStep(await api.redo(this.projectId)); }
  private applyStep(r: StepResult) {
    this.upsertEntities(r.entities);
    this.removeEntities(r.removedIds);
  }

  private sortLayers() {
    this.layers.sort((a, b) => (a.ownerId == null ? 0 : 1) - (b.ownerId == null ? 0 : 1)
      || (a.ownerName ?? '').localeCompare(b.ownerName ?? '') || a.id - b.id);
  }
}
