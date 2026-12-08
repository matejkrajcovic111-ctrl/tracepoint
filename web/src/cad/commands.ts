// The AutoCAD modify commands as step machines. The controller feeds them the selection, clicked points
// (with snaps) and picked objects, typed values and Enter; a command answers with what to say, a change to save
// (one request, one undo step) and whether it is over. The geometry lives in modify.ts.
import type { Entity, EntityType, V3 } from '../api';
import { t, type Key } from '../i18n';
import { distanceReport } from './measure';
import { outlineSegments } from './outline';
import {
  addVertex, breakBetween, breakPart, deleteVertex, explode, extendEnd, joinChains, mirrorPoint, offsetShape,
  rotatePoint, scalePoint, splitAt, transformShape, trimAt, type Geometry, type Shape,
} from './modify';

export type CommandName = 'move' | 'copy' | 'rotate' | 'scale' | 'mirror' | 'offset' | 'trim' | 'extend' | 'break'
  | 'breakatpoint' | 'join' | 'explode' | 'addvertex' | 'delvertex' | 'matchprop' | 'dist' | 'volume' | 'planarea' | 'contour' | 'comment';

export const COMMANDS: CommandName[] = ['move', 'copy', 'rotate', 'scale', 'mirror', 'offset', 'trim', 'extend', 'break',
  'breakatpoint', 'join', 'explode', 'addvertex', 'delvertex', 'matchprop'];

/** The name to type for each command (menus show it). */
export const COMMAND_ALIAS: Record<CommandName, string> = {
  move: 'M', copy: 'C', rotate: 'R', scale: 'SC', mirror: 'MI', offset: 'OF', trim: 'TRIM', extend: 'EX', break: 'BREAK',
  breakatpoint: 'BRP', join: 'JOIN', explode: 'X', addvertex: 'AV', delvertex: 'DV', matchprop: 'MA', dist: 'DI', volume: 'VOL', planarea: 'AA', contour: 'VRS', comment: 'KOM',
};

/** Everything that may be typed (the names above, the full English names and AutoCAD's other short forms). */
export const COMMAND_ALIASES: Record<string, CommandName | 'selectsimilar' | 'selectall'> = {
  M: 'move', MOVE: 'move', C: 'copy', CO: 'copy', CP: 'copy', COPY: 'copy', R: 'rotate', RO: 'rotate', ROTATE: 'rotate',
  SC: 'scale', SCALE: 'scale', MI: 'mirror', MIRROR: 'mirror', OF: 'offset', O: 'offset', OFFSET: 'offset',
  TRIM: 'trim', TR: 'trim', EX: 'extend', EXTEND: 'extend', BREAK: 'break', BR: 'break', BRP: 'breakatpoint',
  BREAKATPOINT: 'breakatpoint', SP: 'breakatpoint', SPLIT: 'breakatpoint', JOIN: 'join', J: 'join', X: 'explode',
  EXPLODE: 'explode', AV: 'addvertex', ADDVERTEX: 'addvertex', DV: 'delvertex', DELVERTEX: 'delvertex',
  MA: 'matchprop', MATCHPROP: 'matchprop', DI: 'dist', DIST: 'dist', MEA: 'dist', MEASUREGEOM: 'dist', SS: 'selectsimilar', SELECTSIMILAR: 'selectsimilar', ALL: 'selectall',
  VOL: 'volume', VOLUME: 'volume', AA: 'planarea', VRS: 'contour', CONTOUR: 'contour', CONTOURS: 'contour',
  KOM: 'comment', COMMENT: 'comment', NOTE: 'comment',
};

export interface NewItem { layerId: number; type: EntityType; geometry: Geometry; props?: Record<string, unknown> }
export interface Change {
  create: NewItem[];
  update: { entity: Entity; geometry?: Geometry; layerId?: number; props?: Record<string, unknown> }[];
  delete: number[];
}
/** measure: a measured path (DI) to save as a measurement polyline on the layer MERANIE. quantity: an outline to
 *  calculate a volume or an area over (temporary, nothing saved). */
export interface Step { change?: Change; say?: string; end?: boolean; measure?: V3[]; quantity?: { kind: 'volume' | 'planarea' | 'contour'; v: V3[]; interval?: number }; comment?: V3 }
export interface CommandCtx {
  get(id: number): Entity | undefined;
  /** Visible objects: cutting edges and boundaries. */
  visible(): Entity[];
  /** Visible objects on unlocked layers. */
  editable(): Entity[];
}
/** What a click means now: choose objects (selection), a point (with snaps), an object, or nothing (type). */
export type Phase = 'select' | 'point' | 'entity' | 'text';

const empty = (): Change => ({ create: [], update: [], delete: [] });
const shapeOf = (e: Entity): Shape => ({ type: e.type, geometry: e.geometry as Geometry });
/** Props a new piece inherits (a point's number never: the server gives a new one; a measurement stays one). */
const inherit = (e: Entity): Record<string, unknown> => ({
  ...(e.props.code ? { code: e.props.code } : {}), ...((e.props as { measure?: boolean }).measure ? { measure: true } : {}),
});
const num = (s: string): number | null => { const v = Number(s.trim().replace(',', '.')); return s.trim() && Number.isFinite(v) ? v : null; };
const LINEWORK: EntityType[] = ['line', 'polyline'];

/** An object becomes these shapes: the first keeps the object (when the type stays), the rest are new. */
function replace(ch: Change, e: Entity, shapes: Shape[]) {
  if (!shapes.length) { ch.delete.push(e.id); return; }
  const [first, ...rest] = shapes;
  if (first.type === e.type) ch.update.push({ entity: e, geometry: first.geometry });
  else { ch.delete.push(e.id); ch.create.push({ layerId: e.layerId, type: first.type, geometry: first.geometry, props: inherit(e) }); }
  for (const s of rest) ch.create.push({ layerId: e.layerId, type: s.type, geometry: s.geometry, props: inherit(e) });
}

function circleSegs(c: V3, r: number): [V3, V3][] {
  const out: [V3, V3][] = [];
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2; const b = ((i + 1) / 48) * Math.PI * 2;
    out.push([[c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), c[2]], [c[0] + r * Math.cos(b), c[1] + r * Math.sin(b), c[2]]]);
  }
  return out;
}

/** Lines to preview a shape (a point as a small cross). */
export function shapeSegs(s: Shape): [V3, V3][] {
  const g = s.geometry;
  if (s.type === 'line' && g.a && g.b) return [[g.a, g.b]];
  if (s.type === 'polyline' && g.v) {
    const out: [V3, V3][] = [];
    for (let i = 1; i < g.v.length; i++) out.push([g.v[i - 1], g.v[i]]);
    if (g.closed && g.v.length > 2) out.push([g.v[g.v.length - 1], g.v[0]]);
    return out;
  }
  if (s.type === 'circle' && g.c && g.r) return circleSegs(g.c, g.r);
  if (s.type === 'point' && g.p) {
    const p = g.p; const d = 0.15;
    return [[[p[0] - d, p[1], p[2]], [p[0] + d, p[1], p[2]]], [[p[0], p[1] - d, p[2]], [p[0], p[1] + d, p[2]]]];
  }
  return [];
}

export abstract class Command {
  phase: Phase = 'select';
  /** The preview shows what goes away (BREAK). */
  readonly previewCuts: boolean = false;
  /** Which objects an object pick may hit. */
  pickTypes: EntityType[] = ['line', 'polyline', 'circle'];
  readonly name: CommandName;
  protected readonly ctx: CommandCtx;
  protected cursor: V3 | null = null;

  constructor(name: CommandName, ctx: CommandCtx) { this.name = name; this.ctx = ctx; }

  abstract prompt(): string;
  /** The objects are chosen (Enter in the selection phase, or a selection made before the command). */
  selected(_ids: number[]): Step { return { end: true }; }
  point(_p: V3, _hit: Entity | null): Step { return {}; }
  /** A typed value or option; null when the command does not understand it. */
  text(_s: string): Step | null { return null; }
  /** Enter or a right click outside the selection phase. */
  enter(): Step { return { end: true }; }
  preview(cursor: V3 | null): [V3, V3][] { this.cursor = cursor; return []; }
  /** Where the measuring box measures from. */
  from(): V3 | null { return null; }
  /** The objects the command works on now (shown selected while it runs). */
  highlight(): number[] { return []; }
  /** A measured path to keep on screen (DI), or null. */
  measured(): V3[] | null { return null; }
  /** The height of the drawing plane a click lands on when no cloud is under the cursor. */
  refZ(): number | null { return this.from()?.[2] ?? null; }
}

const firstZ = (e: Entity | undefined | null): number | null => {
  const g = e?.geometry;
  return (g?.p ?? g?.a ?? g?.v?.[0] ?? g?.c)?.[2] ?? null;
};

// ---- move, copy, rotate, scale, mirror ------------------------------------------------------------

/** The chosen objects and the points sitting on their vertices (they go along, as with grips). */
function withFollowers(ids: number[], ctx: CommandCtx): Entity[] {
  const chosen = ids.map((id) => ctx.get(id)).filter((e): e is Entity => !!e);
  const have = new Set(chosen.map((e) => e.id));
  const verts = chosen.flatMap((e) => (e.type === 'line' ? [e.geometry.a!, e.geometry.b!] : e.type === 'polyline' ? e.geometry.v! : []));
  if (!verts.length) return chosen;
  for (const e of ctx.editable()) {
    const p = e.geometry.p;
    if (e.type !== 'point' || !p || have.has(e.id)) continue;
    if (verts.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 1e-6)) { chosen.push(e); have.add(e.id); }
  }
  return chosen;
}

class Transform extends Command {
  private ents: Entity[] = [];
  private base: V3 | null = null;
  private copies = 0;
  private eraseAsked = false;
  private mirrorTo: V3 | null = null;

  prompt() {
    if (this.phase === 'select') return t('cmd.selectObjects');
    if (this.name === 'mirror') return t(!this.base ? 'cmd.mirror1' : this.eraseAsked ? 'cmd.mirrorErase' : 'cmd.mirror2');
    if (!this.base) return t('cmd.basePoint');
    if (this.name === 'rotate') return t('cmd.angle');
    if (this.name === 'scale') return t('cmd.factor');
    return t(this.name === 'copy' && this.copies ? 'cmd.copyNext' : 'cmd.secondPoint');
  }

  selected(ids: number[]): Step {
    this.ents = withFollowers(ids, this.ctx);
    if (!this.ents.length) return { end: true, say: t('cmd.nothing') };
    this.phase = 'point';
    return {};
  }

  /** The transformation for a second point q (and the radius factor). */
  private map(q: V3): [(p: V3) => V3, number] | null {
    const b = this.base!;
    if (this.name === 'move' || this.name === 'copy') { const dx = q[0] - b[0]; const dy = q[1] - b[1]; return [(p) => [p[0] + dx, p[1] + dy, p[2]], 1]; }
    if (this.name === 'rotate') { const a = Math.atan2(q[1] - b[1], q[0] - b[0]); return [(p) => rotatePoint(p, b, a), 1]; }
    if (this.name === 'scale') { const f = Math.hypot(q[0] - b[0], q[1] - b[1]); return f > 1e-9 ? [(p) => scalePoint(p, b, f), f] : null; }
    if (Math.hypot(q[0] - b[0], q[1] - b[1]) < 1e-9) return null;
    return [(p) => mirrorPoint(p, b, q), 1];
  }

  private apply(f: (p: V3) => V3, rs: number, keep: boolean): Change {
    const ch = empty();
    for (const e of this.ents) {
      const g = transformShape(shapeOf(e), f, rs).geometry;
      if (keep) ch.create.push({ layerId: e.layerId, type: e.type, geometry: g, props: inherit(e) });
      else ch.update.push({ entity: e, geometry: g });
    }
    return ch;
  }

  private done(f: (p: V3) => V3, rs: number): Step {
    if (this.name === 'copy') { this.copies++; return { change: this.apply(f, rs, true) }; }
    return { change: this.apply(f, rs, false), end: true };
  }

  point(p: V3): Step {
    if (this.eraseAsked) return {};
    if (!this.base) { this.base = p; return {}; }
    const m = this.map(p);
    if (!m) return { say: t('cmd.badValue') };
    if (this.name === 'mirror') { this.mirrorTo = p; this.eraseAsked = true; this.phase = 'text'; return {}; }
    return this.done(m[0], m[1]);
  }

  text(s: string): Step | null {
    const u = s.toUpperCase();
    if (this.eraseAsked) {
      if (u === 'Y' || u === 'A' || u === 'YES' || u === 'ANO') return this.finishMirror(true);
      if (u === 'N' || u === 'NO' || u === 'NIE') return this.finishMirror(false);
      return null;
    }
    const v = num(s);
    if (v == null || !this.base) return null;
    const b = this.base;
    if (this.name === 'rotate') { const a = (v * Math.PI) / 180; return this.done((p) => rotatePoint(p, b, a), 1); }
    if (this.name === 'scale') return v > 0 ? this.done((p) => scalePoint(p, b, v), v) : { say: t('cmd.badValue') };
    if (this.name === 'move' || this.name === 'copy') {
      // A distance toward the cursor (AutoCAD's direct distance entry).
      const c = this.cursor; const d = c ? Math.hypot(c[0] - b[0], c[1] - b[1]) : 0;
      if (!c || d < 1e-9 || v <= 0) return { say: t('cad.lengthNeedsCursor') };
      const dx = ((c[0] - b[0]) / d) * v; const dy = ((c[1] - b[1]) / d) * v;
      return this.done((p) => [p[0] + dx, p[1] + dy, p[2]], 1);
    }
    return null;
  }

  private finishMirror(erase: boolean): Step {
    const b = this.base!; const q = this.mirrorTo!;
    return { change: this.apply((p) => mirrorPoint(p, b, q), 1, !erase), end: true };
  }

  enter(): Step { return this.eraseAsked ? this.finishMirror(false) : { end: true }; }

  preview(cursor: V3 | null): [V3, V3][] {
    this.cursor = cursor;
    if (!this.base || !cursor || this.eraseAsked) return [];
    const m = this.map(cursor);
    const lines: [V3, V3][] = [[this.base, cursor]];
    if (m) for (const e of this.ents) lines.push(...shapeSegs(transformShape(shapeOf(e), m[0], m[1])));
    return lines;
  }

  from() { return this.eraseAsked ? null : this.base; }
  highlight() { return this.ents.map((e) => e.id); }
  refZ() { return this.base?.[2] ?? firstZ(this.ents[0]); }
}

// ---- offset -----------------------------------------------------------------------------------------

class Offset extends Command {
  static distance = 1;
  private src: Entity | null = null;
  phase: Phase = 'entity';

  prompt() { return this.src ? t('cmd.offsetSide') : t('cmd.offsetPick').replace('{}', String(Offset.distance)); }

  point(p: V3, hit: Entity | null): Step {
    if (!this.src) {
      if (!hit) return {};
      this.src = hit; this.phase = 'point';
      return {};
    }
    const g = offsetShape(shapeOf(this.src), Offset.distance, p);
    const src = this.src;
    this.src = null; this.phase = 'entity';
    if (!g) return { say: t('cmd.nothing') };
    const ch = empty();
    ch.create.push({ layerId: src.layerId, type: src.type, geometry: g, props: inherit(src) });
    return { change: ch };
  }

  text(s: string): Step | null {
    const v = num(s);
    if (v == null) return null;
    if (v <= 0) return { say: t('cmd.badValue') };
    Offset.distance = v;
    return {};
  }

  enter(): Step {
    if (this.src) { this.src = null; this.phase = 'entity'; return {}; }
    return { end: true };
  }

  preview(cursor: V3 | null): [V3, V3][] {
    this.cursor = cursor;
    if (!this.src || !cursor) return [];
    const g = offsetShape(shapeOf(this.src), Offset.distance, cursor);
    return g ? shapeSegs({ type: this.src.type, geometry: g }) : [];
  }

  highlight() { return this.src ? [this.src.id] : []; }
  refZ() { return firstZ(this.src); }
}

// ---- trim, extend -----------------------------------------------------------------------------------

class TrimExtend extends Command {
  phase: Phase = 'entity';
  prompt() { return t(this.name === 'trim' ? 'cmd.trimPick' : 'cmd.extendPick'); }

  point(p: V3, hit: Entity | null): Step {
    if (!hit) return {};
    const others = this.ctx.visible().filter((e) => e.id !== hit.id && e.type !== 'point').map(shapeOf);
    const ch = empty();
    if (this.name === 'trim') {
      const r = trimAt(shapeOf(hit), others, p);
      if (!r) return { say: t('cmd.nothing') };
      replace(ch, hit, r);
    } else {
      if (hit.type === 'circle') return { say: t('cmd.notThat') };
      const g = extendEnd(shapeOf(hit), others, p);
      if (!g) return { say: t('cmd.noBoundary') };
      ch.update.push({ entity: hit, geometry: g });
    }
    return { change: ch };
  }
}

// ---- break, break at a point --------------------------------------------------------------------------

class Break extends Command {
  phase: Phase = 'entity';
  readonly previewCuts = true;
  private src: Entity | null = null;
  private first: V3 | null = null;
  constructor(name: CommandName, ctx: CommandCtx) {
    super(name, ctx);
    if (name === 'breakatpoint') this.pickTypes = LINEWORK;
  }

  prompt() {
    if (this.name === 'break') return t(this.src ? 'cmd.breakSecond' : 'cmd.breakPick');
    return t(this.src ? 'cmd.splitPoint' : 'cmd.splitPick');
  }

  point(p: V3, hit: Entity | null): Step {
    if (!this.src) {
      if (!hit) return {};
      this.src = hit; this.first = p; this.phase = 'point';
      return {};
    }
    const r = this.name === 'break' ? breakBetween(shapeOf(this.src), this.first!, p) : splitAt(shapeOf(this.src), p);
    if (!r) return { say: t('cmd.nothing') };
    const ch = empty();
    replace(ch, this.src, r);
    return { change: ch, end: true };
  }

  /** The piece that will go, from the first point to where the cursor falls on the object. */
  preview(cursor: V3 | null): [V3, V3][] {
    this.cursor = cursor;
    if (!this.src || !cursor || this.name !== 'break') return [];
    const v = breakPart(shapeOf(this.src), this.first!, cursor);
    if (!v) return [];
    const out: [V3, V3][] = [];
    for (let i = 1; i < v.length; i++) out.push([v[i - 1], v[i]]);
    return out;
  }

  from() { return this.name === 'break' ? this.first : null; }
  highlight() { return this.src ? [this.src.id] : []; }
  refZ() { return this.first?.[2] ?? null; }
}

// ---- commands on a selection: join, explode ---------------------------------------------------------

class OnSelection extends Command {
  prompt() { return t('cmd.selectObjects'); }

  selected(ids: number[]): Step {
    const ents = ids.map((id) => this.ctx.get(id)).filter((e): e is Entity => !!e);
    const ch = empty();
    if (this.name === 'join') {
      const lw = ents.filter((e) => LINEWORK.includes(e.type));
      for (const j of joinChains(lw.map(shapeOf))) {
        if (j.from.length < 2) continue;
        const srcs = j.from.map((i) => lw[i]);
        ch.delete.push(...srcs.map((e) => e.id));
        ch.create.push({ layerId: srcs[0].layerId, type: 'polyline', geometry: j.shape.geometry, props: inherit(srcs[0]) });
      }
    }
    if (this.name === 'explode') for (const e of ents) if (e.type === 'polyline') replace(ch, e, explode(shapeOf(e)));
    const n = ch.create.length + ch.update.length + ch.delete.length;
    if (!n) return { end: true, say: t('cmd.nothing') };
    return { change: ch, end: true };
  }
}

// ---- vertices, match properties ------------------------------------------------------------------

class Vertex extends Command {
  phase: Phase = 'entity';
  private src: Entity | null = null;
  private pick: V3 | null = null;
  constructor(name: CommandName, ctx: CommandCtx) {
    super(name, ctx);
    this.pickTypes = name === 'addvertex' ? LINEWORK : ['polyline'];
  }
  prompt() { return t(this.name === 'delvertex' ? 'cmd.vertexDel' : this.src ? 'cmd.vertexWhere' : 'cmd.vertexAdd'); }

  point(p: V3, hit: Entity | null): Step {
    if (this.name === 'addvertex' && !this.src) {
      if (!hit) return {};
      this.src = hit; this.pick = p; this.phase = 'point';
      return {};
    }
    const src = this.src ?? hit;
    if (!src) return {};
    const g = this.name === 'addvertex' ? addVertex(shapeOf(src), this.pick!, p) : deleteVertex(shapeOf(src), p);
    this.src = null; this.pick = null; this.phase = 'entity';
    if (!g) return { say: t('cmd.nothing') };
    const ch = empty();
    replace(ch, src, [{ type: 'polyline', geometry: g }]);
    return { change: ch };
  }

  enter(): Step {
    if (this.src) { this.src = null; this.pick = null; this.phase = 'entity'; return {}; }
    return { end: true };
  }

  /** The polyline with the new vertex at the cursor. */
  preview(cursor: V3 | null): [V3, V3][] {
    this.cursor = cursor;
    if (!this.src || !cursor) return [];
    const g = addVertex(shapeOf(this.src), this.pick!, cursor);
    return g ? shapeSegs({ type: 'polyline', geometry: g }) : [];
  }

  from() { return this.pick; }
  highlight() { return this.src ? [this.src.id] : []; }
}

class MatchProp extends Command {
  phase: Phase = 'entity';
  pickTypes: EntityType[] = ['point', 'line', 'polyline', 'circle'];
  private src: Entity | null = null;
  prompt() { return t(this.src ? 'cmd.matchTargets' : 'cmd.matchSource'); }

  point(_p: V3, hit: Entity | null): Step {
    if (!hit) return {};
    if (!this.src) { this.src = hit; return {}; }
    if (hit.id === this.src.id) return { say: t('cmd.same') };
    const ch = empty();
    const code = this.src.type === 'point' && hit.type === 'point' ? (this.src.props.code ?? '') : null;
    ch.update.push({ entity: hit, layerId: this.src.layerId, ...(code != null ? { props: code ? { code } : {} } : {}) });
    return { change: ch };
  }

  highlight() { return this.src ? [this.src.id] : []; }
}

/**
 * Measure distance (DI), like AutoCAD's DIST: click points (snaps work); after each one the command line shows the
 * last segment (2D, 3D, Δh, slope) and, from the second segment on, the totals. Enter (or a right click) saves the
 * path as a measurement (a polyline with props.measure on the layer MERANIE, shared and exported); Esc drops it.
 */
class Distance extends Command {
  phase: Phase = 'point';
  private pts: V3[] = [];
  prompt() { return t(this.pts.length ? 'cmd.distNext' : 'cmd.distFirst'); }

  point(p: V3): Step {
    this.pts.push(p);
    const r = distanceReport(this.pts, { slope: t('measure.slope'), total: t('measure.total') });
    return r ? { say: r } : {};
  }

  preview(cursor: V3 | null): [V3, V3][] {
    this.cursor = cursor;
    const segs: [V3, V3][] = [];
    for (let i = 1; i < this.pts.length; i++) segs.push([this.pts[i - 1], this.pts[i]]);
    const last = this.pts[this.pts.length - 1];
    if (last && cursor) segs.push([last, cursor]);
    return segs;
  }

  from() { return this.pts[this.pts.length - 1] ?? null; }
  measured() { return this.pts; }
  enter(): Step { return this.pts.length >= 2 ? { measure: [...this.pts], end: true } : { end: true }; }
}

/** Volume (VOL), Area (AA) and Contours (VRS): click the outline's corners, Enter or right-click calculates
 *  (contours first ask for the interval; Enter keeps the last one). */
class Outline extends Command {
  phase: Phase = 'point';
  private pts: V3[] = [];
  static interval = 0.5;
  prompt() {
    if (this.phase === 'text') return t('cmd.contourInterval').replace('{v}', String(Outline.interval));
    return t(this.pts.length ? 'cmd.outlineNext' : 'cmd.outlineFirst');
  }
  private done(): Step {
    const kind = this.name as 'volume' | 'planarea' | 'contour';
    return { quantity: { kind, v: [...this.pts], ...(kind === 'contour' ? { interval: Outline.interval } : {}) }, end: true };
  }
  text(s: string): Step | null {
    if (this.phase !== 'text') return null;
    const v = num(s);
    if (v == null || v < 0.01 || v > 100) return { say: t('cmd.badValue') };
    Outline.interval = v;
    return this.done();
  }
  point(p: V3): Step { this.pts.push(p); return {}; }
  preview(cursor: V3 | null): [V3, V3][] { this.cursor = cursor; return outlineSegments(this.pts, cursor); }
  from() { return this.pts[this.pts.length - 1] ?? null; }
  enter(): Step {
    if (this.pts.length < 3) return { say: t('cmd.outlineMin') };
    if (this.name === 'contour' && this.phase !== 'text') { this.phase = 'text'; return {}; }
    return this.done();
  }
}

/** Comment (KOM): click where it belongs; the text is written in a box there. */
class PinComment extends Command {
  phase: Phase = 'point';
  prompt() { return t('cmd.commentPoint'); }
  point(p: V3): Step { return { comment: p, end: true }; }
  preview(cursor: V3 | null): [V3, V3][] { this.cursor = cursor; return []; }
  from() { return null; }
  enter(): Step { return { end: true }; }
}

export function makeCommand(name: CommandName, ctx: CommandCtx): Command {
  switch (name) {
    case 'move': case 'copy': case 'rotate': case 'scale': case 'mirror': return new Transform(name, ctx);
    case 'offset': return new Offset(name, ctx);
    case 'trim': case 'extend': return new TrimExtend(name, ctx);
    case 'break': case 'breakatpoint': return new Break(name, ctx);
    case 'addvertex': case 'delvertex': return new Vertex(name, ctx);
    case 'matchprop': return new MatchProp(name, ctx);
    case 'dist': return new Distance(name, ctx);
    case 'volume': case 'planarea': case 'contour': return new Outline(name, ctx);
    case 'comment': return new PinComment(name, ctx);
    default: return new OnSelection(name, ctx);
  }
}

export const commandLabel = (name: CommandName) => t(`modify.${name}` as Key);
