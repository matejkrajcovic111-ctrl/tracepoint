// Runs the drawing tools in the 3D view: clicks (with vertex snap) feed the DrawTool, finished objects go to the
// server, the rubber band follows the cursor. Keys: Enter / right click finish, Backspace drops the last vertex,
// Esc cancels then leaves, Ctrl+Z / Ctrl+Y undo / redo. The command line takes AutoCAD aliases.
// With no tool: a click selects an object (Shift adds or removes), its grips show; a click on a grip and then on
// the new place moves that vertex (with the points on it), point or circle; Delete removes the selection; Esc lets go.
// While drawing or moving a grip, a box at the cursor measures from the last point (switched in the Display panel).
// Drawing aids: object snaps with a glyph at the cursor (F3 all on/off), Q held = height lock (shown on
// the view's frame, at the cursor and as a drop line), F8 = 90° to the previous segment, a typed number = length.
// With "points at vertices", the points of the object being drawn show (with their labels) as the vertices are clicked.
// Modify commands (commands.ts): typed or from the menu; they use the selection or ask for one, then points
// (with snaps) or objects; Enter / right click ends a step, Esc cancels; each result is one request and one undo step.
import { api, type Entity, type V3 } from '../api';
import { measureLayerChoice } from './measurelayer';
import type { DrawAids } from './aids';
import { ScreenIndex, screenPointsOf } from './screenindex';
import { findSnap, type Snap } from './snaps';
import { boxPick, selectionAfter } from './boxselect';
import { lengthPoint, orthoPoint, parseLength, rayPlane, type Plane } from './locks';
import { followers, gripsOf, moveGrip, pickEntity, pickGrip, type Grip } from './grips';
import { measureLines, type MeasureParts } from './measure';
import { toast } from '../dom';
import { t, type Key } from '../i18n';
import type { PointView } from '../viewer/pointview';
import type { CadModel } from './model';
import { segmentsOf, type CadRenderer } from './render';
import { codeFor, DrawTool, type Commit, type ToolName } from './tools';
import { nextNumbers, pickLinework, pickSegment, vertexPoints, type Linework } from './vertexpoints';
import { intersect } from './intersect';
import { COMMAND_ALIASES, commandLabel, makeCommand, type Command, type CommandName, type Step } from './commands';

export const TOOL_KEYS: Record<ToolName, Key> = {
  point: 'cad.tool.point', polyline: 'cad.tool.polyline', circle: 'cad.tool.circle',
  vertexpoints: 'cad.tool.vertexpoints', intersection: 'cad.tool.intersection',
};

const ALIASES: Record<string, ToolName | 'area' | 'undo' | 'redo'> = {
  PO: 'point', POINT: 'point', PL: 'polyline', PLINE: 'polyline', '3P': 'polyline', '3DPOLY': 'polyline',
  CI: 'circle', CIRCLE: 'circle', BV: 'vertexpoints', IN: 'intersection', INTERSECT: 'intersection', AREA: 'area', U: 'undo', UNDO: 'undo', REDO: 'redo',
};

export interface CadUi {
  log: HTMLElement;
  input: HTMLInputElement;
  /** The code for new points (Tool settings panel). */
  pointCode: () => string;
  /** Put a point on every vertex of new lines and polylines (Tool settings panel). */
  vertexPoints: () => boolean;
  /** Which values the measurement box at the cursor shows (CAD settings). */
  measureParts: () => MeasureParts;
  /** Crosshair arms in % of the view (CAD settings). */
  cursorSize: () => number;
  /** Snaps, F8 and Q-Lock (status bar). */
  aids: DrawAids;
  /** Who draws (to show the numbers their next points will get). */
  userId: number;
  /** A point was saved: its number (to show the next one). */
  onPoint: (n: number) => void;
  onToolChange: (name: ToolName | null) => void;
  /** The selection changed (Properties). */
  onSelection: (ids: number[]) => void;
  /** A closed polyline becomes a work area (masters; without it, AREA is not offered). */
  onArea?: (corners: V3[]) => void;
  /** AREA with nothing suitable selected: draw the area's corners over the view (the area lasso). */
  drawArea?: () => void;
}

type SelectMode = 'replace' | 'add' | 'remove';

const isTyping = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;

export class CadController {
  private readonly view: PointView;
  private readonly model: CadModel;
  private readonly renderer: CadRenderer;
  private readonly ui: CadUi;
  private tool: DrawTool | null = null;
  private cursor: V3 | null = null;
  private snap: Snap | null = null;
  private readonly glyph: HTMLElement;
  private readonly qCursor: HTMLElement;
  /** Where the cursor would be without Q-Lock (for the drop line to the locked height). */
  private unlocked: V3 | null = null;
  /** Where Q went down (the plane is drawn around it). */
  private qCenter: V3 | null = null;
  private moveQueued = false;
  private lastPx: { x: number; y: number } | null = null;
  /** The visible objects' boxes on screen, for the camera position and drawing it was made for (screenindex.ts). */
  private screenIx: { stamp: number; list: Entity[]; ix: ScreenIndex<Entity> } | null = null;
  private readonly selected = new Set<number>();
  /**
   * The pointer tool (toolbar, top left): 'pan' (the hand, the default) only moves the view, a click on empty space
   * clears the selection; 'select' (the arrow) opens the window / crossing box there. Inside a command the box
   * always works (commands choose objects with it).
   */
  private pointer: 'pan' | 'select' = 'pan';
  private pointerListeners = new Set<(p: 'pan' | 'select') => void>();
  get pointerTool() { return this.pointer; }
  setPointerTool(p: 'pan' | 'select') {
    if (this.box && p === 'pan') this.cancelBox();
    this.pointer = p;
    for (const fn of this.pointerListeners) fn(p);
  }
  onPointerTool(fn: (p: 'pan' | 'select') => void) { this.pointerListeners.add(fn); }
  /** An open selection box: its first corner (screen px) and what it does (Shift adds, Ctrl removes). */
  private box: { from: { x: number; y: number }; mode: SelectMode } | null = null;
  private readonly boxEl: HTMLElement;
  private grip: Grip | null = null;
  private readonly measureBox: HTMLElement;
  /** The modify command running, and whether its last change is still being saved. */
  private cmd: Command | null = null;
  private readonly cross: HTMLElement;
  private busy = false;
  /** What Enter on an empty command line repeats. */
  private repeat: (() => void) | null = null;

  constructor(view: PointView, model: CadModel, renderer: CadRenderer, ui: CadUi) {
    this.view = view;
    this.model = model;
    this.renderer = renderer;
    this.ui = ui;
    view.onClick((e, pick) => this.onClick(e, pick?.position ?? null));
    view.addInterceptor((e) => {
      if (this.box) {
        if (e.type === 'dblclick') return true;
        if (e.type === 'mousedown' && e.button === 2) { this.cancelBox(); return true; }
        return false;
      }
      if (this.grip) {
        if (e.type === 'dblclick') return true;
        if (e.type === 'mousedown' && e.button === 2) { this.cancelGrip(); return true; }
        return false;
      }
      if (this.cmd) {
        if (e.type === 'dblclick') return true;
        if (e.type === 'mousedown' && e.button === 2) { this.commandEnter(); return true; }
        return false;
      }
      if (!this.tool) {
        if (e.type === 'mousedown' && e.button === 2 && this.repeat) { this.repeat(); return true; }
        return false;
      }
      if (e.type === 'dblclick') return true; // no flight while drawing: two quick clicks are two vertices
      if (e.type === 'mousedown' && e.button === 2) { this.finish(); return true; }
      return false;
    });
    this.measureBox = document.createElement('div');
    this.measureBox.className = 'cad-measure mono';
    this.measureBox.hidden = true;
    view.element.append(this.measureBox);
    this.glyph = document.createElement('div');
    this.glyph.className = 'snap-glyph';
    this.glyph.hidden = true;
    view.element.append(this.glyph);
    this.boxEl = document.createElement('div');
    this.boxEl.className = 'select-box';
    this.boxEl.hidden = true;
    view.element.append(this.boxEl);
    this.cross = document.createElement('div');
    this.cross.className = 'cad-cross';
    this.cross.hidden = true;
    this.cross.innerHTML = '<div class="h"></div><div class="v"></div><div class="box"></div>';
    view.element.append(this.cross);
    view.element.classList.add('cad-cursor');
    this.qCursor = document.createElement('div');
    this.qCursor.className = 'qlock-cursor mono';
    this.qCursor.hidden = true;
    view.element.append(this.qCursor);
    ui.aids.onChange(() => { this.showQLock(); this.refreshCursor(); });
    addEventListener('keyup', (e) => { if (e.key.toLowerCase() === 'q' && ui.aids.qLock != null) { ui.aids.setQLock(null); this.refreshCursor(); } });
    addEventListener('blur', () => { if (ui.aids.qLock != null) ui.aids.setQLock(null); });
    // Objects that are gone (undo, someone else) leave the selection.
    model.onChange(() => {
      for (const id of [...this.selected]) if (!model.entities.has(id)) this.selected.delete(id);
      if (this.grip && !model.entities.has(this.grip.id)) this.grip = null;
      this.showSelection();
    });
    view.element.addEventListener('mousemove', (e) => this.onMove(e));
    view.element.addEventListener('mouseleave', () => { this.cross.hidden = true; this.cursor = null; this.snap = null; this.lastPx = null; this.renderer.setHover(null); this.updatePreview(); });
    addEventListener('keydown', (e) => this.onKey(e));
    ui.input.addEventListener('keydown', (e) => this.onCommandKey(e));
    this.say(t('cad.ready'));
  }

  get active(): ToolName | null { return this.tool?.name ?? null; }

  /** The selected objects' ids (export of the selection). */
  selectedIds(): number[] { return [...this.selected]; }

  /** AREA: one selected closed polyline becomes the area; otherwise the area lasso starts (masters). */
  startArea() {
    if (!this.ui.onArea || !this.ui.drawArea) { this.say(t('area.mastersOnly')); return; }
    if (this.selected.size === 1) {
      const e = this.model.entities.get([...this.selected][0]);
      if (e?.type === 'polyline' && e.geometry.closed && (e.geometry.v?.length ?? 0) >= 3) {
        this.clearSelection();
        this.ui.onArea(e.geometry.v!);
        return;
      }
    }
    if (this.cmd) this.endCommand(true);
    if (this.tool) this.stop();
    this.ui.drawArea();
  }

  start(name: ToolName) {
    if (this.cmd) this.endCommand(true);
    this.renderer.setMeasure(null);
    if (this.box) { this.box = null; this.boxEl.hidden = true; }
    this.clearSelection();
    this.tool = new DrawTool(name);
    this.repeat = () => this.start(name);
    this.view.element.classList.add('drawing');
    this.ui.onToolChange(name);
    this.say(`${t(TOOL_KEYS[name])}: ${t(this.tool.prompt() as Key)}`);
    this.updatePreview();
  }

  stop() {
    if (!this.tool) return;
    this.tool = null;
    this.view.element.classList.remove('drawing');
    this.ui.onToolChange(null);
    this.renderer.setPreview(null);
    this.say(t('cad.ready'));
  }

  async undo() {
    if (this.tool?.pending.length) { this.tool.backspace(); this.updatePreview(); return; }
    try { await this.model.undo(); } catch (e) { this.fail(e); }
  }

  async redo() {
    try { await this.model.redo(); } catch (e) { this.fail(e); }
  }

  // ---- input --------------------------------------------------------------------------------
  private onClick(e: MouseEvent, _cloud: V3 | null): boolean {
    if (this.cmd && (this.cmd.phase !== 'select' || this.grip)) { this.commandClick(e); return true; }
    if (!this.tool) return this.selectClick(e);
    if (this.tool.name === 'vertexpoints') { this.pointsOnLinework(this.local(e)); return true; }
    if (this.tool.name === 'intersection') { this.intersectionClick(this.local(e)); return true; }
    const p = this.resolve(this.local(e))?.p;
    if (!p) { toast(t('cad.noPoint')); return true; }
    this.commit(this.tool.click(p));
    this.say(t(this.tool.prompt() as Key));
    this.updatePreview();
    return true;
  }

  private finish() {
    if (!this.tool) return;
    this.commit(this.tool.finish());
    this.say(t(this.tool.prompt() as Key));
    this.updatePreview();
  }

  private onMove(e: MouseEvent) {
    // Over the buttons and bars on top of the view the ordinary cursor shows, not the drawing cross.
    if (!(e.target instanceof HTMLCanvasElement) && !this.box && !e.buttons) { this.cross.hidden = true; return; }
    this.lastPx = this.local(e);
    this.placeCross();
    if (this.box) this.drawBox(this.lastPx);
    if (this.moveQueued || e.buttons) return; // no highlight while orbiting or panning
    this.moveQueued = true;
    requestAnimationFrame(() => {
      this.moveQueued = false;
      if (!this.lastPx) return;
      // The line or polyline under the cursor lights up with its vertices (where to click to snap).
      const project = this.view.screenProjector();
      this.renderer.setHover(pickLinework(this.nearCursor(this.lastPx, 8) as Linework[], project, this.lastPx, 8) as Entity | null);
      this.refreshCursor();
    });
  }

  /** The visible objects whose box on screen comes within r px of the cursor. */
  private nearCursor(px: { x: number; y: number }, r: number): Entity[] {
    const list = this.model.visibleEntities();
    const stamp = this.view.screenStamp();
    if (!this.screenIx || this.screenIx.stamp !== stamp || this.screenIx.list !== list) {
      this.screenIx = { stamp, list, ix: new ScreenIndex(list, screenPointsOf, this.view.screenProjector(), this.view.viewportSize()) };
    }
    return this.screenIx.ix.near(px, r);
  }

  /** The crosshair at the mouse; the pick box shows while a click chooses objects (not while it places a point). */
  private placeCross() {
    const px = this.lastPx;
    if (!px) { this.cross.hidden = true; return; }
    const picking = !this.tool && !this.grip && (!this.cmd || this.cmd.phase === 'select' || this.cmd.phase === 'entity');
    this.cross.hidden = false;
    this.cross.classList.toggle('picking', picking);
    this.cross.style.setProperty('--x', `${px.x}px`);
    this.cross.style.setProperty('--y', `${px.y}px`);
    const el = this.view.element;
    this.cross.style.setProperty('--arm', `${Math.round((this.ui.cursorSize() / 100) * Math.max(el.clientWidth, el.clientHeight))}px`);
  }

  /** Where the cursor lands now (snaps, locks), and the preview from it. */
  private refreshCursor() {
    this.placeQCursor();
    this.placeCross();
    if (!this.lastPx || (!this.tool && !this.grip && this.cmd?.phase !== 'point' && !this.cmd?.from())) { this.snap = null; this.showGlyph(); if (this.cmd) this.updatePreview(); return; }
    const r = this.resolve(this.lastPx);
    this.snap = r?.snap ?? null;
    this.cursor = r?.p ?? null;
    this.showGlyph();
    this.updatePreview();
  }

  private onKey(e: KeyboardEvent) {
    if (document.querySelector('.modal-backdrop')) return;
    const typing = isTyping(e.target);
    const k = e.key;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !typing) {
      if (k.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); void this.undo(); return; }
      if (k.toLowerCase() === 'y' || (k.toLowerCase() === 'z' && e.shiftKey)) { e.preventDefault(); void this.redo(); return; }
      if (k.toLowerCase() === 'a' && !this.tool) { e.preventDefault(); this.selectAll(); return; }
      return;
    }
    if (typing) return;
    if (k === 'F3') { e.preventDefault(); this.ui.aids.toggleAll(); this.say(this.ui.aids.anySnap ? t('aids.snapsOn') : t('aids.snapsOff')); return; }
    if (k === 'F8') { e.preventDefault(); this.ui.aids.toggleOrtho(); this.say(`F8 ${this.ui.aids.ortho ? t('aids.on') : t('aids.off')}`); return; }
    // Q held: lock the height under the cursor (not a command letter).
    if (k.toLowerCase() === 'q' && !e.altKey) {
      e.preventDefault();
      if (!e.repeat && this.ui.aids.qLock == null && this.lastPx) {
        const r = this.resolve(this.lastPx, { locks: false });
        if (r) { this.qCenter = r.p; this.ui.aids.setQLock(r.p[2]); this.say(`Q-LOCK: Z ${r.p[2].toFixed(3)}`); this.refreshCursor(); }
      }
      return;
    }
    if (k === 'Escape' && this.grip) { e.preventDefault(); this.cancelGrip(); return; }
    if (k === 'Escape' && this.box) { e.preventDefault(); this.cancelBox(); return; }
    if (this.cmd && (k === 'Escape' || k === 'Enter' || k === 'Delete' || k === 'Backspace')) {
      e.preventDefault();
      if (k === 'Escape') this.endCommand(true);
      else if (k === 'Enter') this.commandEnter();
      return;
    }
    // A measurement left on screen (DI ended): Esc removes it.
    if (k === 'Escape' && !this.tool && this.renderer.hasMeasure) { e.preventDefault(); this.renderer.setMeasure(null); return; }
    if (k === 'Escape' && !this.tool && this.selected.size) { e.preventDefault(); this.clearSelection(); return; }
    if (k === 'Delete' && !this.tool && this.selected.size) { e.preventDefault(); void this.deleteSelected(); return; }
    if (k === 'Escape' && this.tool) { e.preventDefault(); this.escape(); return; }
    if (k === 'Enter') { e.preventDefault(); if (this.tool) this.finish(); else this.repeat?.(); return; }
    if (k === 'Backspace' && this.tool) { e.preventDefault(); this.tool.backspace(); this.updatePreview(); return; }
    // Typing a command anywhere goes to the command line (AutoCAD habit).
    if (k.length === 1 && /[a-z0-9]/i.test(k) && !e.altKey) this.ui.input.focus();
  }

  private onCommandKey(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); this.ui.input.value = ''; this.ui.input.blur(); if (this.cmd) this.endCommand(true); else if (this.tool) this.escape(); else this.renderer.setMeasure(null); return; }
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation();
    const cmd = this.ui.input.value.trim().toUpperCase();
    this.ui.input.value = '';
    this.ui.input.blur();
    if (!cmd) { if (this.cmd) this.commandEnter(); else if (this.tool) this.finish(); else this.repeat?.(); return; }
    this.say(`> ${cmd}`);
    // A running command reads its values and options first (a distance, R for the radius, Y/N …).
    if (this.cmd) {
      const step = this.cmd.text(cmd);
      if (step) { void this.handle(step); return; }
    }
    if (cmd === 'C' && this.tool?.name === 'polyline') { this.commit(this.tool.close()); this.updatePreview(); return; }
    const m = COMMAND_ALIASES[cmd];
    if (m === 'selectall') { this.selectAll(); return; }
    if (m === 'selectsimilar') { this.selectSimilar(); return; }
    if (m) { this.runCommand(m); return; }
    const len = parseLength(cmd);
    if (len != null && this.tool) { this.typedLength(len); return; }
    const a = ALIASES[cmd];
    if (!a && this.cmd) { this.say(t('cmd.badValue')); return; }
    if (!a) { this.say(`${t('cad.unknown')}: ${cmd}`); return; }
    if (this.cmd && a !== 'undo' && a !== 'redo') this.endCommand(true);
    if (a === 'undo') void this.undo();
    else if (a === 'redo') void this.redo();
    else if (a === 'area') this.startArea();
    else this.start(a);
  }

  private escape() {
    if (!this.tool) return;
    if (this.tool.cancel() === 'exit') this.stop();
    else { this.say(`${t('cad.cancelled')} · ${t(this.tool.prompt() as Key)}`); this.updatePreview(); }
  }

  // ---- helpers ------------------------------------------------------------------------------
  private local(e: MouseEvent) {
    const r = this.view.element.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  /** Where a click at `px` lands: an object snap, else the cloud; then F8 and Q-Lock (without a cloud under the
   *  cursor, the locked height's plane meets the cursor ray). */
  private resolve(px: { x: number; y: number }, opts: { locks?: boolean } = {}): { p: V3; snap: Snap | null } | null {
    const a = this.ui.aids;
    const pending = (this.tool?.pending ?? []) as V3[];
    const from = this.grip ? this.grip.p : pending.at(-1) ?? this.cmd?.from() ?? null;
    // Snaps lie within 10 px of the cursor: only the objects near it.
    const targets = this.nearCursor(px, 10);
    const snap = a.anySnap ? findSnap(targets, this.view.screenProjector(), px, a.snaps, { from, extra: pending }) : null;
    let p: V3 | null = snap?.p ?? this.view.pickAt(px.x, px.y)?.position ?? null;
    this.unlocked = p;
    if (opts.locks === false) return p ? { p, snap } : null;
    const lock: Plane | null = a.qLock != null ? { x0: 0, y0: 0, z0: a.qLock, a: 0, b: 0 } : null;
    if (!p && lock) p = rayPlane(this.view.rayAt(px.x, px.y), lock);
    const z = !p && !this.tool ? this.cmd?.refZ() ?? null : null;
    if (z != null) p = rayPlane(this.view.rayAt(px.x, px.y), { x0: 0, y0: 0, z0: z, a: 0, b: 0 });
    if (!p) return null;
    if (!snap && a.ortho && this.tool?.name === 'polyline' && pending.length >= 2) p = orthoPoint(pending[pending.length - 2], pending[pending.length - 1], p);
    if (a.qLock != null) p = [p[0], p[1], a.qLock];
    return { p, snap };
  }

  /** The snap glyph and its name next to the cursor. */
  private showGlyph() {
    const s = this.snap;
    this.glyph.hidden = !s;
    if (!s) return;
    this.glyph.dataset.kind = s.kind;
    this.glyph.textContent = t(`snap.${s.kind}` as Key);
    this.glyph.style.transform = `translate(${Math.round(s.px.x)}px, ${Math.round(s.px.y)}px)`;
  }

  // ---- typed lengths, Q-Lock display, points while drawing ------------------------------------
  /** A typed number: the next point at that plan distance toward the cursor (a circle: the radius). */
  private typedLength(len: number) {
    const tool = this.tool!;
    const last = tool.pending.at(-1) as V3 | undefined;
    if (!last || tool.name === 'point' || tool.name === 'vertexpoints') { this.say(t('cad.lengthNeedsStart')); return; }
    const p = this.cursor ? lengthPoint(last, this.cursor, len) : null;
    if (!p) { this.say(t('cad.lengthNeedsCursor')); return; }
    const q: V3 = this.ui.aids.qLock != null && tool.name !== 'circle' ? [p[0], p[1], this.ui.aids.qLock] : p;
    this.commit(tool.click(tool.name === 'circle' ? [q[0], q[1], last[2]] : q));
    this.say(t(tool.prompt() as Key));
    this.updatePreview();
  }

  /** Q-Lock: the faint blue plane at the locked height and the badge at the cursor. */
  private showQLock() {
    const z = this.ui.aids.qLock;
    if (z != null && this.qCenter) {
      // About as wide as the view at that distance (10 m at least).
      const c = this.view.cameraPosition();
      const d = Math.hypot(c[0] - this.qCenter[0], c[1] - this.qCenter[1], c[2] - this.qCenter[2]);
      this.renderer.setQPlane([this.qCenter[0], this.qCenter[1], z], Math.max(10, d * 1.2));
    } else this.renderer.setQPlane(null);
    this.placeQCursor();
  }

  /** The Q badge next to the cursor while Q-Lock is on. */
  private placeQCursor() {
    const z = this.ui.aids.qLock;
    this.qCursor.hidden = z == null || !this.lastPx;
    if (z == null || !this.lastPx) return;
    this.qCursor.textContent = `Q  ${z.toFixed(3)}`;
    // Left of the cursor, so it never covers the measuring box (right of it).
    this.qCursor.style.transform = `translate(${Math.round(this.lastPx.x - 12)}px, ${Math.round(this.lastPx.y + 14)}px) translateX(-100%)`;
  }

  /** "Points at vertices": the points of the object being drawn, with the numbers they will get. */
  private showPendingPoints() {
    const tool = this.tool;
    if (!tool || tool.name !== 'polyline' || !this.ui.vertexPoints() || !tool.pending.length) {
      this.renderer.setPending([]);
      return;
    }
    const pts = vertexPoints(tool.pending as V3[], this.knownPoints());
    const nums = nextNumbers(this.model.entities.values(), this.ui.userId, pts.length);
    this.renderer.setPending(pts.map((p, i) => ({ p, props: nums[i] != null ? { number: nums[i]! } : {} })));
  }

  private updatePreview() {
    this.showPendingPoints();
    if (this.cmd && !this.grip) {
      const lines = this.cmd.phase === 'select' ? [] : this.cmd.preview(this.cursor);
      this.renderer.setPreview(lines.length ? { lines, cut: this.cmd.previewCuts } : null);
      this.showMeasure(this.cmd.from());
      return;
    }
    // Q-Lock: a drop line from what is under the cursor to the locked height.
    const drop: [V3, V3][] = this.ui.aids.qLock != null && this.unlocked && this.cursor && Math.abs(this.unlocked[2] - this.cursor[2]) > 0.001
      ? [[this.unlocked, this.cursor]] : [];
    if (this.grip) {
      const e = this.model.entities.get(this.grip.id);
      const moved = e && this.cursor ? { ...e, geometry: moveGrip(e, this.grip, this.cursor) } as Entity : null;
      const lines = moved ? [...segmentsOf(moved), [this.grip.p, this.cursor!] as [V3, V3], ...drop] : [];
      this.renderer.setPreview({ lines, circle: moved?.type === 'circle' ? { c: moved.geometry.c!, r: moved.geometry.r! } : undefined });
      this.showMeasure(this.grip.p);
      return;
    }
    const pv = this.tool ? this.tool.preview(this.cursor) : null;
    this.renderer.setPreview(pv ? { ...pv, lines: [...pv.lines, ...drop] } : null);
    const from = this.tool?.pending.at(-1) as V3 | undefined;
    this.showMeasure(this.tool && this.tool.name !== 'vertexpoints' && this.tool.name !== 'intersection' ? from ?? null : null);
  }

  /** The measurement box next to the cursor: from `from` to the cursor. */
  private showMeasure(from: V3 | null) {
    const lines = from && this.cursor && this.lastPx ? measureLines(from, this.cursor, this.ui.measureParts(), { slope: t('measure.slope') }) : [];
    this.measureBox.hidden = !lines.length;
    if (!lines.length) return;
    this.measureBox.textContent = lines.join('\n');
    this.measureBox.style.transform = `translate(${Math.round(this.lastPx!.x + 18)}px, ${Math.round(this.lastPx!.y + 18)}px)`;
  }

  // ---- selection and grips ------------------------------------------------------------------
  private editable(): Entity[] {
    return this.model.visibleEntities().filter((e) => !this.model.isLocked(e.layerId));
  }

  private selectClick(e: MouseEvent): boolean {
    const px = this.local(e);
    const project = this.view.screenProjector();
    if (this.grip) {
      const to = this.resolve(px)?.p ?? null;
      if (!to) { toast(t('cad.noPoint')); return true; }
      const ent = this.model.entities.get(this.grip.id);
      const grip = this.grip;
      this.grip = null;
      this.renderer.setPreview(null);
      this.measureBox.hidden = true;
      if (ent) {
        // The points on a moved vertex go along (one undo step); shown at once, saved in the background.
        const changes = [{ entity: ent, geometry: moveGrip(ent, grip, to) },
          ...followers(this.model.entities.values(), ent, grip, to).map((f) => ({ entity: this.model.entities.get(f.id)!, geometry: f.geometry }))];
        this.model.updateMany(changes).then(() => this.say(t('cad.moved')), (err) => this.fail(err));
      }
      this.showSelection();
      return true;
    }
    // Shift adds, Ctrl removes; with either, a click never picks up a grip (a point on a vertex can be clicked).
    const mode: SelectMode = this.cmd ? (e.shiftKey || e.ctrlKey || e.metaKey ? 'remove' : 'add')
      : e.ctrlKey || e.metaKey ? 'remove' : e.shiftKey ? 'add' : 'replace';
    if (this.box) { this.finishBox(px); return true; }
    // A grip of a selected object: pick it up.
    const grips = [...this.selected].flatMap((id) => { const s = this.model.entities.get(id); return s ? gripsOf(s) : []; });
    const g = mode === 'replace' && !this.cmd ? pickGrip(grips, project, px, 9) : null;
    if (g) {
      this.grip = g;
      this.cursor = g.p;
      this.say(t('cad.gripMove'));
      this.showSelection();
      return true;
    }
    // Ctrl looks only among the selected objects (a point on a selected polyline's vertex comes first).
    const pool = mode === 'remove' ? this.editable().filter((x) => this.selected.has(x.id)) : this.editable();
    const hit = pickEntity(pool, project, px, 10);
    if (hit) {
      this.setSelected(selectionAfter(this.selected, [hit.id], mode));
      this.saySelection();
      return true;
    }
    // Empty space with the hand: no box; a plain click clears the selection.
    if (!this.cmd && this.pointer === 'pan') {
      if (mode === 'replace' && this.selected.size) this.clearSelection();
      return true;
    }
    // Empty space: the first corner of a window (to the right) or crossing (to the left).
    this.box = { from: px, mode };
    this.drawBox(px);
    return true;
  }

  private drawBox(to: { x: number; y: number }) {
    const b = this.box!;
    const crossing = to.x < b.from.x;
    const s = this.boxEl.style;
    s.left = `${Math.min(b.from.x, to.x)}px`; s.top = `${Math.min(b.from.y, to.y)}px`;
    s.width = `${Math.abs(to.x - b.from.x)}px`; s.height = `${Math.abs(to.y - b.from.y)}px`;
    this.boxEl.classList.toggle('crossing', crossing);
    this.boxEl.hidden = false;
    const key = crossing ? 'cad.boxCrossing' : 'cad.boxWindow';
    if (this.boxSaid !== key) { this.boxSaid = key; this.say(t(key)); }
  }
  private boxSaid = '';

  private finishBox(to: { x: number; y: number }) {
    const b = this.box!;
    this.box = null; this.boxSaid = '';
    this.boxEl.hidden = true;
    // Two clicks in one place: an empty click (lets go of the selection).
    if (Math.hypot(to.x - b.from.x, to.y - b.from.y) < 4) { if (b.mode === 'replace') this.clearSelection(); return; }
    const { ids } = boxPick(this.editable(), this.view.screenProjector(), b.from, to);
    this.setSelected(selectionAfter(this.selected, ids, b.mode));
    if (this.selected.size) this.saySelection(); else this.say(`${t('cad.selected')}: 0`);
  }

  private cancelBox() {
    this.box = null; this.boxSaid = '';
    this.boxEl.hidden = true;
    this.say(t('cad.cancelled'));
  }

  private setSelected(ids: number[]) {
    this.selected.clear();
    for (const id of ids) this.selected.add(id);
    this.showSelection();
  }

  private saySelection() {
    if (!this.selected.size) return;
    if (this.selected.size > 1 || this.cmd) { this.say(`${t('cad.selected')}: ${this.selected.size}`); return; }
    const e = this.model.entities.get([...this.selected][0]);
    if (!e) return;
    const what = e.type === 'point' ? `${t('cad.tool.point')} ${e.props.number ?? ''}${e.props.code ? ` / ${e.props.code}` : ''}` : t(`cad.tool.${e.type}` as Key);
    this.say(`${t('cad.selected')}: ${what} · ${t('cad.selectHint')}`);
  }

  private showSelection() {
    const ents = [...this.selected].map((id) => this.model.entities.get(id)).filter((e): e is Entity => !!e);
    this.ui.onSelection(ents.map((e) => e.id));
    if (this.cmd && this.cmd.phase !== 'select') {
      const lit = this.cmd.highlight().map((id) => this.model.entities.get(id)).filter((e): e is Entity => !!e);
      this.renderer.setSelection(lit, [], null);
      return;
    }
    this.renderer.setSelection(ents, this.cmd ? [] : ents.flatMap((e) => gripsOf(e)), this.grip);
  }

  private clearSelection() {
    this.grip = null;
    this.selected.clear();
    this.renderer.setPreview(null);
    this.measureBox.hidden = true;
    this.showSelection();
  }

  private cancelGrip() {
    this.grip = null;
    this.renderer.setPreview(null);
    this.measureBox.hidden = true;
    this.say(t('cad.cancelled'));
    this.showSelection();
  }

  // ---- modify commands ---------------------------------------------------------------------
  /** Start a modify command: with objects selected it takes them, otherwise it asks for them. */
  runCommand(name: CommandName) {
    if (this.tool) this.stop();
    if (this.cmd) this.endCommand(true);
    if (this.grip) this.cancelGrip();
    if (this.box) this.cancelBox();
    this.renderer.setMeasure(null);
    const ctx = { get: (id: number) => this.model.entities.get(id), visible: () => this.model.visibleEntities(), editable: () => this.editable() };
    this.cmd = makeCommand(name, ctx);
    this.repeat = () => this.runCommand(name);
    this.view.element.classList.add('drawing');
    this.say(commandLabel(name));
    if (this.cmd.phase === 'select' && this.selected.size) { void this.handle(this.cmd.selected([...this.selected])); return; }
    if (this.cmd.phase !== 'select') this.clearSelection();
    this.say(this.cmd.prompt());
    this.refreshCursor();
  }

  private commandClick(e: MouseEvent) {
    const cmd = this.cmd!;
    if (this.busy || cmd.phase === 'text') return;
    const px = this.local(e);
    if (cmd.phase === 'point') {
      const p = this.resolve(px)?.p;
      if (!p) { toast(t('cad.noPoint')); return; }
      void this.handle(cmd.point(p, null));
      return;
    }
    const pool = this.editable().filter((x) => cmd.pickTypes.includes(x.type));
    const hit = pickEntity(pool, this.view.screenProjector(), px, 10);
    if (!hit) { this.say(t('cmd.pickNothing')); return; }
    void this.handle(cmd.point(this.nearestOn(hit, px), hit));
  }

  /** The point of an object nearest to the cursor on screen (where it was picked). */
  private nearestOn(e: Entity, px: { x: number; y: number }): V3 {
    if (e.type === 'point') return e.geometry.p!;
    const project = this.view.screenProjector();
    let best = Infinity; let out: V3 = segmentsOf(e)[0]?.[0] ?? e.geometry.c!;
    for (const [a, b] of segmentsOf(e)) {
      const pa = project(a); const pb = project(b);
      if (!pa || !pb) continue;
      const dx = pb.x - pa.x; const dy = pb.y - pa.y; const l2 = dx * dx + dy * dy;
      const u = l2 ? Math.min(1, Math.max(0, ((px.x - pa.x) * dx + (px.y - pa.y) * dy) / l2)) : 0;
      const d = Math.hypot(pa.x + dx * u - px.x, pa.y + dy * u - px.y);
      if (d < best) { best = d; out = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]; }
    }
    return out;
  }

  /** Enter or a right click: the selection is complete, or the step / command ends. */
  private commandEnter() {
    const cmd = this.cmd;
    if (!cmd || this.busy) return;
    if (this.box) this.cancelBox();
    if (cmd.phase === 'select') {
      if (!this.selected.size) { this.endCommand(true); return; }
      void this.handle(cmd.selected([...this.selected]));
      return;
    }
    void this.handle(cmd.enter());
  }

  private async handle(step: Step) {
    const cmd = this.cmd;
    if (!cmd) return;
    if (step.say) this.say(step.say);
    const path = cmd.measured();
    if (path) this.renderer.setMeasure(path, this.ui.measureParts());
    if (step.measure) {
      this.busy = true;
      try { await this.saveMeasurement(step.measure); } catch (err) { this.fail(err); } finally { this.busy = false; }
    }
    if (step.change) {
      this.busy = true;
      try {
        const r = await this.model.apply(step.change);
        this.say(`${t('cmd.done')}: ${commandLabel(cmd.name)} · ${t('cmd.counts').replace('{c}', String(r.created.length)).replace('{u}', String(r.updated.length)).replace('{d}', String(r.deleted.length))}`);
      } catch (err) { this.fail(err); } finally { this.busy = false; }
    }
    if (this.cmd !== cmd) return;
    if (step.end) { this.endCommand(false); return; }
    if (cmd.phase !== 'select') this.selected.clear();
    this.showSelection();
    this.say(cmd.prompt());
    this.refreshCursor();
  }

  /** A measured path (DI) becomes a measurement polyline on the user's personal MERANIE (made on first use). */
  private async saveMeasurement(v: V3[]) {
    const choice = measureLayerChoice(this.model.layers, this.ui.userId);
    let layerId: number;
    if ('use' in choice) layerId = choice.use;
    else {
      const made = await api.createLayer(this.model.projectId, choice.create);
      this.model.upsertLayer(made);
      layerId = made.id;
    }
    await this.model.apply({ create: [{ layerId, type: 'polyline', geometry: { v, closed: false }, props: { measure: true } }], update: [], delete: [] });
    this.say(t('cmd.distSaved'));
  }

  private endCommand(cancelled: boolean) {
    if (!this.cmd) return;
    this.cmd = null;
    // The temporary measured line goes: a saved measurement shows as a polyline with its tags.
    this.renderer.setMeasure(null);
    this.view.element.classList.remove('drawing');
    this.renderer.setPreview(null);
    this.measureBox.hidden = true;
    this.clearSelection();
    this.say(cancelled ? t('cad.cancelled') : t('cad.ready'));
  }

  get command(): CommandName | null { return this.cmd?.name ?? null; }

  /** Select one object and bring it into view, with some room around it (History, Recent changes). */
  showEntity(id: number) {
    const e = this.model.entities.get(id);
    if (!e) return false;
    const pts = e.type === 'point' && e.geometry.p ? [e.geometry.p] : segmentsOf(e).flat();
    if (!pts.length) return false;
    const min = [0, 1, 2].map((k) => Math.min(...pts.map((p) => p[k]))) as V3;
    const max = [0, 1, 2].map((k) => Math.max(...pts.map((p) => p[k]))) as V3;
    const pad = Math.max(5, (max[0] - min[0] + max[1] - min[1]) * 0.3);
    this.view.fitExtent([min[0] - pad, min[1] - pad, min[2]], [max[0] + pad, max[1] + pad, max[2]]);
    this.setSelected([id]);
    return true;
  }

  /** Every visible object on an unlocked layer (Ctrl+A, ALL). */
  selectAll() {
    if (this.tool) return;
    this.setSelected(this.editable().map((e) => e.id));
    this.say(`${t('cad.selected')}: ${this.selected.size}`);
  }

  /** Adds every visible object of the same type and layer as the selected ones (SELECTSIMILAR). */
  selectSimilar() {
    if (!this.selected.size) { this.say(t('cmd.selectFirst')); return; }
    const kinds = new Set([...this.selected].map((id) => this.model.entities.get(id)).filter((e): e is Entity => !!e).map((e) => `${e.type}:${e.layerId}`));
    this.setSelected(this.editable().filter((e) => kinds.has(`${e.type}:${e.layerId}`)).map((e) => e.id));
    this.say(`${t('cad.selected')}: ${this.selected.size}`);
  }

  private async deleteSelected() {
    const ids = [...this.selected];
    this.clearSelection();
    try {
      await this.model.deleteMany(ids);
      this.say(`${t('cad.deleted')}: ${ids.length}`);
    } catch (e) { this.fail(e); }
  }

  private commit(list: Commit[]) {
    for (const c of list) {
      const vertices = c.type === 'polyline' ? c.geometry.v : null;
      if (vertices && this.ui.vertexPoints()) {
        // The object and points on its vertices in one go (one undo step).
        const pts = vertexPoints(vertices, this.knownPoints());
        this.model.createMany([{ type: c.type, geometry: c.geometry }, ...this.pointItems(pts, undefined)])
          .then((made) => this.saidPoints(made.filter((e) => e.type === 'point')), (err) => this.fail(err));
        continue;
      }
      const code = c.type === 'point' ? codeFor(this.tool?.name ?? 'point', this.ui.pointCode()) : undefined;
      const props = code ? { code } : undefined;
      this.model.create(c.type, c.geometry, props).then((e) => this.saidPoints([e]), (err) => this.fail(err));
    }
  }

  /** Intersection tool: the first click picks a line (segment), the second one makes the point where they cross. */
  private intersectionClick(px: { x: number; y: number }) {
    const tool = this.tool!;
    const project = this.view.screenProjector();
    const hit = pickLinework(this.nearCursor(px, 8) as Linework[], project, px, 8);
    const seg = hit ? pickSegment(hit, project, px) : null;
    if (!seg) { this.say(t('cad.noLinework')); return; }
    const first = tool.first;
    if (!first) { tool.setFirst(seg); this.say(t('cad.intersectSecond')); this.updatePreview(); return; }
    const same = (a: V3, b: V3) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
    if ((same(first[0], seg[0]) && same(first[1], seg[1])) || (same(first[0], seg[1]) && same(first[1], seg[0]))) {
      this.say(t('cad.intersectSame')); return;
    }
    const r = intersect(first, seg);
    if ('error' in r) { this.say(t(r.error === 'parallel' ? 'cad.intersectParallel' : 'cad.intersectFar')); return; }
    tool.setFirst(null);
    this.updatePreview();
    const code = codeFor('intersection', this.ui.pointCode());
    this.model.create('point', { p: r.p }, code ? { code } : undefined).then((e) => {
      this.saidPoints([e]);
      if (r.onExtension) this.say(t('cad.intersectOnExtension'));
      this.say(t('cad.intersectFirst'));
    }, (err) => this.fail(err));
  }

  /** Points on the vertices of the line or polyline under the cursor (those that have none yet). */
  private pointsOnLinework(px: { x: number; y: number }) {
    const project = this.view.screenProjector();
    const hit = pickLinework(this.model.visibleEntities() as Linework[], project, px, 8);
    if (!hit) { this.say(t('cad.noLinework')); return; }
    const g = hit.geometry;
    const pts = vertexPoints(hit.type === 'line' ? [g.a!, g.b!] : g.v!, this.knownPoints());
    if (!pts.length) { this.say(t('cad.vertexPointsDone')); return; }
    this.model.createMany(this.pointItems(pts, undefined)).then((made) => this.saidPoints(made), (err) => this.fail(err));
  }

  private knownPoints(): V3[] {
    return [...this.model.entities.values()].filter((e) => e.type === 'point' && e.geometry.p).map((e) => e.geometry.p!);
  }

  /** New points; `code` only for single points (codeFor), never for vertex points. */
  private pointItems(pts: V3[], code: string | undefined) {
    return pts.map((p) => ({ type: 'point' as const, geometry: { p }, props: code ? { code } : {} }));
  }

  private saidPoints(points: { type: string; props: { number?: number; code?: string } }[]) {
    const nums = points.filter((e) => e.type === 'point' && e.props.number != null).map((e) => e.props.number!);
    if (!nums.length) return;
    this.ui.onPoint(nums[nums.length - 1]);
    const code = points[0].props.code;
    const which = nums.length === 1 ? String(nums[0]) : `${nums[0]}–${nums[nums.length - 1]}`;
    this.say(`${t(nums.length === 1 ? 'cad.tool.point' : 'cad.points')} ${which}${code ? ` / ${code}` : ''}`);
  }

  private fail(e: unknown) {
    const m = (e as Error).message;
    this.say(m);
    toast(m, 'error');
  }

  private say(text: string) {
    const line = document.createElement('div');
    line.textContent = text;
    this.ui.log.append(line);
    while (this.ui.log.childElementCount > 200) this.ui.log.firstElementChild?.remove();
    this.ui.log.scrollTop = this.ui.log.scrollHeight;
  }
}
