// The drawing's objects in the browser. A change of many objects is one change: the model counted the layers and
// redrew the whole drawing for each object, so undoing a few hundred objects in a large drawing took minutes. The
// visible objects are worked out once per change, not on every call (hover, labels and snapping ask every frame).

interface Item { id: number; layerId: number; version: number }

export class EntitySet<E extends Item> {
  private map = new Map<number, E>();
  private visibleList: E[] | null = null;
  private countMap: Map<number, number> | null = null;

  get size() { return this.map.size; }
  get(id: number) { return this.map.get(id); }
  has(id: number) { return this.map.has(id); }
  values() { return this.map.values(); }
  /** Read-only view of the objects by id. */
  get all(): ReadonlyMap<number, E> { return this.map; }

  /** The objects from the server again. */
  replaceAll(list: E[]) {
    this.map = new Map(list.map((e) => [e.id, e]));
    this.changed();
  }

  /** New or changed objects; an older version than the one here (a late live message) is ignored. Whether any changed. */
  upsert(list: E[]): boolean {
    let any = false;
    for (const e of list) {
      const old = this.map.get(e.id);
      if (old && old.version > e.version) continue;
      this.map.set(e.id, e);
      any = true;
    }
    if (any) this.changed();
    return any;
  }

  /** Whether any of the ids was here. */
  remove(ids: Iterable<number>): boolean {
    let any = false;
    for (const id of ids) if (this.map.delete(id)) any = true;
    if (any) this.changed();
    return any;
  }

  /** A layer was switched on or off. */
  visibilityChanged() { this.visibleList = null; }

  /** The objects on layers that are on (the same array until something changes; do not modify it). */
  visible(isOn: (layerId: number) => boolean): E[] {
    this.visibleList ??= [...this.map.values()].filter((e) => isOn(e.layerId));
    return this.visibleList;
  }

  /** Objects per layer. */
  counts(): ReadonlyMap<number, number> {
    if (!this.countMap) {
      this.countMap = new Map();
      for (const e of this.map.values()) this.countMap.set(e.layerId, (this.countMap.get(e.layerId) ?? 0) + 1);
    }
    return this.countMap;
  }

  private changed() {
    this.visibleList = null;
    this.countMap = null;
  }
}
