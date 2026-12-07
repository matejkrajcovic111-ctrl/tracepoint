// three.js objects for the drawing: lines/polylines/circles as screen-width lines, points as small balls, and
// "number / code" labels with the height under them over the canvas. Everything is drawn on top of the cloud
// (never hidden by points).
import {
  BufferGeometry, CanvasTexture, Color, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, PlaneGeometry, Points,
  PointsMaterial, type Object3D,
} from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import type { Entity, V3 } from '../api';
import { pointLabel, type LabelParts } from './vertexpoints';
import { byPriority, declutter, type Box } from './declutter';
import { classicUi } from '../uimode';
import { measureLabels, type MeasureParts } from './measure';
import { t } from '../i18n';
import { DEFAULT_POINT_STYLE, type PointShape, type PointStyle } from './pointstyle';
import type { Grip } from './grips';
import type { PointView } from '../viewer/pointview';
import { layerColor } from './aci';
import { lineweightPx } from './linetypes';
import type { CadModel } from './model';
import { nearestK } from './nearestk';
import type { Preview } from './tools';
import { authorColor } from '../history/describe';

/** Colour by author with one person chosen: everyone else's drawing. */
const OTHERS = '#5b6170';

const CIRCLE_SEGMENTS = 72;
const MAX_LABELS = 300;
/** Measured paths (DI): amber, apart from drawing, selection and preview colours. */
/** At most this many value tags of saved measurements on screen (the nearest). */
const MAX_MEASURE_TAGS = 300;
const MEASURE = 0xffb020;
const PREVIEW = '#4da3ff';
const HOVER = '#ffc233';
const SELECT = '#3d8bff';
const ACTIVE_GRIP = '#ff4040';

const theme = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

/** The straight pieces an entity is drawn with (real coordinates). */
export function segmentsOf(e: Entity): [V3, V3][] {
  const g = e.geometry;
  if (e.type === 'line' && g.a && g.b) return [[g.a, g.b]];
  if (e.type === 'polyline' && g.v) {
    const out: [V3, V3][] = [];
    for (let i = 1; i < g.v.length; i++) out.push([g.v[i - 1], g.v[i]]);
    if (g.closed && g.v.length > 2) out.push([g.v[g.v.length - 1], g.v[0]]);
    return out;
  }
  if (e.type === 'circle' && g.c && g.r) return circleSegments(g.c, g.r);
  return [];
}

function circleSegments(c: V3, r: number): [V3, V3][] {
  const out: [V3, V3][] = [];
  let prev: V3 = [c[0] + r, c[1], c[2]];
  for (let i = 1; i <= CIRCLE_SEGMENTS; i++) {
    const a = (i / CIRCLE_SEGMENTS) * Math.PI * 2;
    const p: V3 = [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), c[2]];
    out.push([prev, p]);
    prev = p;
  }
  return out;
}

/** A small shaded ball (lit from the upper left); the layer colour tints it. */
function ballTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const shade = g.createRadialGradient(24, 22, 3, 32, 32, 30);
  shade.addColorStop(0, '#ffffff');
  shade.addColorStop(0.35, '#e6e6e6');
  shade.addColorStop(0.85, '#7a7a7a');
  shade.addColorStop(1, '#4a4a4a');
  g.fillStyle = shade;
  g.beginPath();
  g.arc(32, 32, 29, 0, Math.PI * 2);
  g.fill();
  const tex = new CanvasTexture(c);
  tex.anisotropy = 1;
  return tex;
}

/** An X, for points drawn as crosses. */
function crossTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.strokeStyle = '#fff';
  g.lineWidth = 9;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(10, 10); g.lineTo(54, 54); g.moveTo(54, 10); g.lineTo(10, 54);
  g.stroke();
  return new CanvasTexture(c);
}

/** A hollow circle, for points drawn as circles. */
function ringTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.strokeStyle = '#fff';
  g.lineWidth = 9;
  g.beginPath();
  g.arc(32, 32, 25, 0, Math.PI * 2);
  g.stroke();
  return new CanvasTexture(c);
}

/** A hollow square with a dark outline (stays visible on any cloud): the marker on the vertices under the cursor. */
function squareTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.strokeStyle = '#000';
  g.lineWidth = 16;
  g.strokeRect(10, 10, 44, 44);
  g.strokeStyle = '#fff';
  g.lineWidth = 8;
  g.strokeRect(10, 10, 44, 44);
  return new CanvasTexture(c);
}

/** A filled square with a dark edge: a grip of a selected object. */
function filledSquareTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(4, 4, 56, 56);
  g.fillStyle = '#fff';
  g.fillRect(12, 12, 40, 40);
  return new CanvasTexture(c);
}

function onTop(o: Object3D, order: number) {
  o.renderOrder = order;
  o.frustumCulled = false;
  return o;
}

export class CadRenderer {
  private readonly view: PointView;
  private readonly model: CadModel;
  private readonly group = new Group();
  private readonly lineMat = new LineMaterial({ linewidth: 2, vertexColors: true, depthTest: false, depthWrite: false });
  private readonly previewMat = new LineMaterial({ linewidth: 1.5, color: PREVIEW, transparent: true, depthTest: false, depthWrite: false, dashed: false });
  private readonly cutMat = new LineMaterial({ linewidth: 5, color: 0xff4d4d, transparent: true, depthTest: false, depthWrite: false, dashed: false });
  private readonly pointMat: PointsMaterial;
  private readonly markMat: PointsMaterial;
  private lines: LineSegments2 | null = null;
  /** LWT on: the lines of each other width (px), with a material per width; the usual 2 px stay in `lines`. */
  private weighted = new Map<number, { mat: LineMaterial; obj: LineSegments2 | null }>();
  private showLineweights = false;
  private points: Points | null = null;
  private pendingPoints: Points | null = null;
  /** Q-Lock: a faint blue level plane at the locked height, in the cloud's scene so it cuts through the cloud. */
  private qPlane: Mesh | null = null;
  /** Points of the object being drawn (not saved yet), with their labels. */
  private pending: { p: V3; props: { number?: number; code?: string } }[] = [];
  private pendingKey = '';
  private preview: LineSegments2 | null = null;
  /** A measured path (DI): stays on screen after the command until Esc or the next command. */
  private measure: LineSegments2 | null = null;
  private measureMarks: Points | null = null;
  private measureLabels: { p: V3; el: HTMLElement }[] = [];
  /** Tags of the saved measurements (polylines with props.measure): the nearest ones, re-chosen with the labels. */
  private savedTags: { p: V3; el: HTMLElement; d: number }[] = [];
  private savedTagPool: HTMLElement[] = [];
  /** The values ticked in CAD settings → Measuring at the cursor (read when the tags are chosen). */
  private measureParts: () => MeasureParts = () => ({ d: true, s: true, dh: true, slope: true });
  private readonly measureMat = new LineMaterial({ linewidth: 2.5, color: MEASURE, depthTest: false, depthWrite: false });
  private readonly measureMarkMat = new PointsMaterial({ size: 9, sizeAttenuation: false, color: MEASURE, depthTest: false, depthWrite: false });
  private mark: Points | null = null;
  private hover: LineSegments2 | null = null;
  private hoverMarks: Points | null = null;
  private hoverKey = '';
  private selection: LineSegments2 | null = null;
  private gripMarks: Points | null = null;
  private activeMark: Points | null = null;
  private readonly selectMat = new LineMaterial({ linewidth: 5, color: SELECT, transparent: true, opacity: 0.8, depthTest: false, depthWrite: false });
  private readonly gripMat: PointsMaterial;
  private readonly activeMat: PointsMaterial;
  private readonly hoverMat = new LineMaterial({ linewidth: 6, color: HOVER, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false });
  private readonly vertexMat: PointsMaterial;
  private readonly shapes: Record<PointShape, CanvasTexture>;
  private readonly labelHost: HTMLElement;
  /** d: distance to the camera when chosen; forced: a point being drawn (always labelled). */
  private labels: { p: V3; el: HTMLElement; d: number; forced: boolean }[] = [];
  /** The visible points (worked out again when the model's visible list changes). */
  private pointsOf: { list: Entity[]; points: Entity[] } | null = null;
  private labelPool: HTMLElement[] = [];
  private labelPick = 0;
  private labelParts: LabelParts = { number: true, code: true, height: true };
  private labelSize = 11;
  private readonly offFrame: () => void;

  constructor(view: PointView, model: CadModel) {
    // Smooth ends for the opaque lines when the view multisamples (see-through ones would show a dot pattern;
    // their long edges are smoothed by the multisampling itself).
    this.lineMat.alphaToCoverage = view.smoothEdges;
    this.measureMat.alphaToCoverage = view.smoothEdges;
    this.view = view;
    this.model = model;
    this.shapes = { ball: ballTexture(), cross: crossTexture(), ring: ringTexture() };
    const tex = this.shapes.ball;
    this.pointMat = new PointsMaterial({ size: 10, sizeAttenuation: false, map: tex, vertexColors: true, transparent: true, alphaTest: 0.5, depthTest: false, depthWrite: false });
    this.vertexMat = new PointsMaterial({ size: 17, sizeAttenuation: false, map: squareTexture(), color: HOVER, transparent: true, alphaTest: 0.3, depthTest: false, depthWrite: false });
    const filled = filledSquareTexture();
    this.gripMat = new PointsMaterial({ size: 14, sizeAttenuation: false, map: filled, color: SELECT, transparent: true, alphaTest: 0.3, depthTest: false, depthWrite: false });
    this.activeMat = new PointsMaterial({ size: 16, sizeAttenuation: false, map: filled, color: ACTIVE_GRIP, transparent: true, alphaTest: 0.3, depthTest: false, depthWrite: false });
    this.markMat = new PointsMaterial({ size: 13, sizeAttenuation: false, color: PREVIEW, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false });
    view.overlay.add(this.group);
    this.labelHost = document.createElement('div');
    this.labelHost.className = 'cad-labels';
    view.element.append(this.labelHost);
    // At most one rebuild per frame, however many changes arrive (another person's batch comes object by object).
    model.onChange(() => this.queueRefresh());
    this.offFrame = view.onFrame(() => this.frame());
    this.refresh();
  }

  private byAuthor: { on: boolean; only: number | null } = { on: false, only: null };
  private pointStyle: PointStyle = DEFAULT_POINT_STYLE;

  /** Colour by author (masters): every object in its author's colour; with `only`, everyone else's drawing greyed. */
  setColorByAuthor(on: boolean, only: number | null = null) {
    this.byAuthor = { on, only };
    this.setPointStyle(this.pointStyle);
    this.refresh();
  }

  private refreshQueued = false;
  private queueRefresh() {
    if (this.refreshQueued) return;
    this.refreshQueued = true;
    requestAnimationFrame(() => { this.refreshQueued = false; this.refresh(); });
  }

  /** LWT: draw lines with their layer's lineweight (lineweightPx), or all at the usual width. */
  setLineweights(on: boolean) {
    if (on === this.showLineweights) return;
    this.showLineweights = on;
    this.refresh();
  }

  /** Rebuild the drawing from the model (also after a theme change: colour 7 flips). */
  refresh() {
    this.view.invalidate();
    const th = theme();
    // Lines grouped by screen width; 2 px (Default, or LWT off) is the usual material.
    const byWidth = new Map<number, { pos: number[]; col: number[] }>([[2, { pos: [], col: [] }]]);
    const pPos: number[] = [];
    const pCol: number[] = [];
    const c = new Color();
    for (const e of this.model.visibleEntities()) {
      const l = this.model.layer(e.layerId);
      if (this.byAuthor.on) c.set(this.byAuthor.only == null || this.byAuthor.only === e.authorId ? authorColor(e.authorId) : OTHERS);
      else c.set(l ? layerColor(l, th) : '#ffffff');
      if (e.type === 'point' && e.geometry.p) {
        const s = this.view.toScene(e.geometry.p);
        pPos.push(s.x, s.y, s.z);
        pCol.push(c.r, c.g, c.b);
        continue;
      }
      const px = this.showLineweights && l ? lineweightPx(l.lineweight) : 2;
      let bucket = byWidth.get(px);
      if (!bucket) byWidth.set(px, bucket = { pos: [], col: [] });
      for (const [a, b] of segmentsOf(e)) {
        const sa = this.view.toScene(a), sb = this.view.toScene(b);
        bucket.pos.push(sa.x, sa.y, sa.z, sb.x, sb.y, sb.z);
        bucket.col.push(c.r, c.g, c.b, c.r, c.g, c.b);
      }
    }
    const usual = byWidth.get(2)!;
    this.replace('lines', usual.pos.length ? this.segments(usual.pos, usual.col, this.lineMat, 20) : null);
    for (const [px, w] of this.weighted) {
      if (w.obj) { this.group.remove(w.obj); w.obj.geometry.dispose(); w.obj = null; }
      if (!byWidth.has(px)) { w.mat.dispose(); this.weighted.delete(px); }
    }
    for (const [px, b] of byWidth) {
      if (px === 2 || !b.pos.length) continue;
      let w = this.weighted.get(px);
      if (!w) {
        const mat = new LineMaterial({ linewidth: px, vertexColors: true, depthTest: false, depthWrite: false });
        mat.alphaToCoverage = this.lineMat.alphaToCoverage;
        mat.resolution.copy(this.lineMat.resolution);
        this.weighted.set(px, w = { mat, obj: null });
      }
      w.obj = this.segments(b.pos, b.col, w.mat, 20);
      this.group.add(w.obj);
    }
    this.replace('points', pPos.length ? this.pointsObject(pPos, pCol, this.pointMat, 21) : null);
    this.labelPick = 0; // re-choose labels on the next frame
    this.hoverKey = '?'; this.setHover(null); // the highlighted object may have changed or gone
  }

  /** Highlight the line or polyline under the cursor and mark its vertices (null: nothing under the cursor). */
  setHover(e: Entity | null) {
    const key = e ? `${e.id}:${e.version}` : '';
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    const pos: number[] = [];
    const marks: number[] = [];
    if (e) {
      for (const [a, b] of segmentsOf(e)) {
        const sa = this.view.toScene(a), sb = this.view.toScene(b);
        pos.push(sa.x, sa.y, sa.z, sb.x, sb.y, sb.z);
      }
      const g = e.geometry;
      for (const v of e.type === 'line' ? [g.a!, g.b!] : e.type === 'polyline' ? g.v ?? [] : g.c ? [g.c] : []) {
        const s = this.view.toScene(v);
        marks.push(s.x, s.y, s.z);
      }
    }
    this.replace('hover', pos.length ? this.segments(pos, null, this.hoverMat, 19) : null);
    this.replace('hoverMarks', marks.length ? this.pointsObject(marks, null, this.vertexMat, 24) : null);
  }

  /** The selected objects: highlighted, with their grips on the vertices; the grip being moved in red. */
  setSelection(ents: Entity[], grips: Grip[], active: Grip | null) {
    const pos: number[] = [];
    for (const e of ents) {
      if (e.type === 'point' && e.geometry.p) continue;
      for (const [a, b] of segmentsOf(e)) {
        const sa = this.view.toScene(a), sb = this.view.toScene(b);
        pos.push(sa.x, sa.y, sa.z, sb.x, sb.y, sb.z);
      }
    }
    const at = (list: Grip[]) => list.flatMap((g) => { const s = this.view.toScene(g.p); return [s.x, s.y, s.z]; });
    const ends = at(grips);
    this.replace('selection', pos.length ? this.segments(pos, null, this.selectMat, 19) : null);
    this.replace('gripMarks', ends.length ? this.pointsObject(ends, null, this.gripMat, 25) : null);
    this.replace('activeMark', active ? this.pointsObject(at([active]), null, this.activeMat, 26) : null);
  }

  /** How drawn points look: shape, one colour for all (or the layer's) and size (Display panel). */
  setPointStyle(st: PointStyle = DEFAULT_POINT_STYLE) {
    this.pointStyle = st;
    const m = this.pointMat;
    m.map = this.shapes[st.shape];
    m.size = st.size;
    m.vertexColors = !st.color || this.byAuthor.on; // by author, points take their author's colour too
    m.color.set(st.color ?? '#ffffff');
    m.needsUpdate = true;
  }

  /** Text size of the point labels in px (CAD settings). */
  setLabelSize(px: number) {
    this.labelSize = px;
    this.labelHost.style.setProperty('--label-size', `${px}px`);
  }

  /** Q-Lock's plane: a level square at `center`'s height, `size` metres across (null: none). */
  setQPlane(center: V3 | null, size = 0) {
    if (this.qPlane) { this.qPlane.removeFromParent(); this.qPlane.geometry.dispose(); (this.qPlane.material as MeshBasicMaterial).dispose(); this.qPlane = null; }
    if (!center) return;
    const m = new Mesh(new PlaneGeometry(size, size), new MeshBasicMaterial({
      color: 0x4aa3ff, transparent: true, opacity: 0.3, side: DoubleSide, depthWrite: false,
    }));
    const s = this.view.toScene(center);
    m.position.set(s.x, s.y, s.z); // PlaneGeometry lies in XY: level in a Z-up scene
    m.renderOrder = 10;
    m.frustumCulled = false;
    this.view.cut.add(m);
    this.qPlane = m;
  }

  /** The points of the object being drawn ("points at vertices"), shown with their labels before they are saved. */
  setPending(list: { p: V3; props: { number?: number; code?: string } }[]) {
    const key = JSON.stringify(list);
    if (key === this.pendingKey) return;
    this.pendingKey = key;
    this.pending = list;
    const pos: number[] = [];
    const col: number[] = [];
    const l = this.model.currentLayer();
    const c = new Color(l ? layerColor(l, theme()) : '#ffffff');
    for (const it of list) { const s = this.view.toScene(it.p); pos.push(s.x, s.y, s.z); col.push(c.r, c.g, c.b); }
    this.replace('pendingPoints', pos.length ? this.pointsObject(pos, col, this.pointMat, 21) : null);
    this.labelPick = 0;
  }

  /** Which parts of the point labels are shown (CAD settings). */
  setLabelParts(p: LabelParts) { this.labelParts = p; this.labelPick = 0; }

  /** Show a measured path (points in order) with the ticked values (measureLabels), or remove it (null). */
  setMeasure(points: V3[] | null, show: MeasureParts = { d: true, s: false, dh: false, slope: false }) {
    const pts = points ?? [];
    const pos: number[] = [];
    for (let i = 1; i < pts.length; i++) {
      const a = this.view.toScene(pts[i - 1]), b = this.view.toScene(pts[i]);
      pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
    this.replace('measure', pos.length ? this.segments(pos, null, this.measureMat, 24) : null);
    const marks = pts.flatMap((p) => { const s = this.view.toScene(p); return [s.x, s.y, s.z]; });
    this.replace('measureMarks', marks.length ? this.pointsObject(marks, null, this.measureMarkMat, 25) : null);
    for (const l of this.measureLabels) l.el.remove();
    this.measureLabels = measureLabels(pts, show, { slope: t('measure.slope'), total: 'Σ' }).map(({ p, text }) => {
      const el = document.createElement('div');
      el.className = `cad-measure-label mono${text.startsWith('Σ') ? ' total' : ''}`;
      el.textContent = text;
      this.labelHost.append(el);
      return { p, el };
    });
  }

  /** Where the ticked measuring values come from (CAD settings). */
  setMeasureParts(fn: () => MeasureParts) { this.measureParts = fn; this.labelPick = 0; }

  get hasMeasure() { return !!this.measure || !!this.measureMarks; }

  setPreview(p: Preview | null, snapped: V3 | null = null) {
    const segs = p ? [...p.lines, ...(p.circle ? circleSegments(p.circle.c, p.circle.r) : [])] : [];
    const pos: number[] = [];
    for (const [a, b] of segs) {
      const sa = this.view.toScene(a), sb = this.view.toScene(b);
      pos.push(sa.x, sa.y, sa.z, sb.x, sb.y, sb.z);
    }
    this.replace('preview', pos.length ? this.segments(pos, null, p?.cut ? this.cutMat : this.previewMat, 22) : null);
    if (snapped) {
      const s = this.view.toScene(snapped);
      this.replace('mark', this.pointsObject([s.x, s.y, s.z], null, this.markMat, 23));
    } else this.replace('mark', null);
  }

  dispose() {
    this.offFrame();
    for (const k of ['lines', 'points', 'preview', 'measure', 'measureMarks', 'mark', 'hover', 'hoverMarks', 'selection', 'gripMarks', 'activeMark', 'pendingPoints'] as const) this.replace(k, null);
    for (const w of this.weighted.values()) { if (w.obj) { this.group.remove(w.obj); w.obj.geometry.dispose(); } w.mat.dispose(); }
    this.weighted.clear();
    this.setQPlane(null);
    this.group.removeFromParent();
    this.labelHost.remove();
  }

  // ---- internals ----------------------------------------------------------------------------
  private segments(pos: number[], col: number[] | null, mat: LineMaterial, order: number) {
    const g = new LineSegmentsGeometry();
    g.setPositions(pos);
    if (col) g.setColors(col);
    return onTop(new LineSegments2(g, mat), order) as LineSegments2;
  }

  private pointsObject(pos: number[], col: number[] | null, mat: PointsMaterial, order: number) {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    if (col) g.setAttribute('color', new Float32BufferAttribute(col, 3));
    return onTop(new Points(g, mat), order) as Points;
  }

  private replace(key: 'lines' | 'points' | 'preview' | 'measure' | 'measureMarks' | 'mark' | 'hover' | 'hoverMarks' | 'selection' | 'gripMarks' | 'activeMark' | 'pendingPoints', obj: LineSegments2 | Points | null) {
    const old = this[key];
    if (old) { this.group.remove(old); old.geometry.dispose(); }
    (this as unknown as Record<string, unknown>)[key] = obj;
    if (obj) this.group.add(obj);
  }

  private frame() {
    const { width, height } = this.view.viewportSize();
    this.lineMat.resolution.set(width, height);
    for (const w of this.weighted.values()) w.mat.resolution.set(width, height);
    this.previewMat.resolution.set(width, height);
    this.cutMat.resolution.set(width, height);
    this.measureMat.resolution.set(width, height);
    this.hoverMat.resolution.set(width, height);
    this.selectMat.resolution.set(width, height);
    // Which points get a label: the nearest ones to the camera, re-chosen a few times a second.
    const now = performance.now();
    if (now - this.labelPick > 250) { this.labelPick = now; this.chooseLabels(); }
    const project = this.view.screenProjector();
    // Simpler interface: a label that would cover one already shown is left out (live measurements first, then the
    // point labels nearest-first, then saved measurements). Boxes estimated from the text: monospace, known size.
    const tidy = !classicUi();
    const size = this.labelSize;
    const textBox = (el: HTMLElement) => {
      const lines = (el.textContent ?? '').split('\n');
      return { w: Math.max(...lines.map((x) => x.length)) * size * 0.62 + 4, h: lines.length * size * 1.25 + 2 };
    };
    type Spot = { el: HTMLElement; tf: string | null; box: Box | null; forced: boolean; d: number };
    const spots: Spot[] = [];
    // Centred just above the spot (however many lines).
    const above = (el: HTMLElement, s: { x: number; y: number }) => {
      if (!tidy) return null;
      const b = textBox(el);
      return { x0: s.x - b.w / 2, y0: s.y - b.h - 8, x1: s.x + b.w / 2, y1: s.y - 8 };
    };
    for (const l of this.measureLabels) {
      const s = project(l.p);
      const ok = s && !(s.x < -80 || s.y < -20 || s.x > width + 80 || s.y > height + 20);
      spots.push({ el: l.el, tf: ok ? `translate(calc(${Math.round(s.x)}px - 50%), calc(${Math.round(s.y)}px - 100% - 8px))` : null,
        box: ok ? above(l.el, s) : null, forced: true, d: 0 });
    }
    for (const l of this.labels) {
      const s = project(l.p);
      const ok = s && l.el.textContent && !(s.x < -50 || s.y < -20 || s.x > width + 50 || s.y > height + 20);
      if (!ok) { spots.push({ el: l.el, tf: null, box: null, forced: l.forced, d: l.d }); continue; }
      // Next to the point, above it: the first line's bottom just over the point (scales with the text size).
      const x = Math.round(s.x + 6 + size * 0.2), y = Math.round(s.y - size * 1.6);
      const b = tidy ? textBox(l.el) : null;
      spots.push({ el: l.el, tf: `translate(${x}px, ${y}px)`, box: b && { x0: x, y0: y, x1: x + b.w, y1: y + b.h }, forced: l.forced, d: l.d });
    }
    for (const l of this.savedTags) {
      const s = project(l.p);
      const ok = s && !(s.x < -80 || s.y < -20 || s.x > width + 80 || s.y > height + 20);
      spots.push({ el: l.el, tf: ok ? `translate(calc(${Math.round(s.x)}px - 50%), calc(${Math.round(s.y)}px - 100% - 8px))` : null,
        box: ok ? above(l.el, s) : null, forced: false, d: l.d });
    }
    if (!tidy) { for (const x of spots) place(x.el, x.tf); return; }
    // Forced ones first, then point labels and saved measurements together, nearest to the camera first.
    const order = byPriority(spots);
    const keep = declutter(order.map((i) => (spots[i].tf ? spots[i].box : null)));
    order.forEach((i, k) => { const x = spots[i]; place(x.el, x.tf && (keep[k] || x.forced) ? x.tf : null); });
  }

  private chooseLabels() {
    this.chooseMeasureTags();
    const cam = this.view.cameraPosition();
    const list = this.model.visibleEntities();
    if (this.pointsOf?.list !== list) this.pointsOf = { list, points: list.filter((e) => e.type === 'point' && !!e.geometry.p) };
    // The points being drawn are labelled first, then the nearest to the camera (a heap: sorting all of a large
    // drawing's points four times a second took a third of an orbit on an office PC).
    const cands: { props: Entity['props']; geometry: { p?: V3 } }[] = [
      ...this.pending.map((it) => ({ props: it.props, geometry: { p: it.p } })), ...this.pointsOf.points];
    const forced = this.pending.length;
    const chosen = nearestK(cands.length, (i) => {
      if (i < forced) return -1;
      const p = cands[i].geometry.p!;
      const dx = p[0] - cam[0], dy = p[1] - cam[1], dz = p[2] - cam[2];
      return dx * dx + dy * dy + dz * dz;
    }, MAX_LABELS).map((i) => ({ e: cands[i], forced: i < forced }));
    while (this.labelPool.length < chosen.length) {
      const el = document.createElement('div');
      el.className = 'cad-label mono';
      this.labelHost.append(el);
      this.labelPool.push(el);
    }
    this.labels = chosen.map(({ e, forced: f }, i) => {
      const el = this.labelPool[i];
      const text = pointLabel(e.props, e.geometry.p!, this.labelParts).join('\n');
      if (el.textContent !== text) el.textContent = text;
      const p = e.geometry.p!;
      return { p, el, d: Math.hypot(p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]), forced: f };
    });
    for (let i = chosen.length; i < this.labelPool.length; i++) this.labelPool[i].style.display = 'none';
  }

  /** Tags for the saved measurements on visible layers: the MAX_MEASURE_TAGS nearest to the camera. */
  private chooseMeasureTags() {
    const cam = this.view.cameraPosition();
    const show = this.measureParts();
    const words = { slope: t('measure.slope'), total: 'Σ' };
    const tags: { p: V3; text: string; d: number }[] = [];
    for (const e of this.model.visibleEntities()) {
      if (e.type !== 'polyline' || !(e.props as { measure?: boolean }).measure || !e.geometry.v) continue;
      for (const l of measureLabels(e.geometry.v, show, words)) {
        tags.push({ ...l, d: Math.hypot(l.p[0] - cam[0], l.p[1] - cam[1], l.p[2] - cam[2]) });
      }
    }
    tags.sort((a, b) => a.d - b.d);
    const chosen = tags.slice(0, MAX_MEASURE_TAGS);
    while (this.savedTagPool.length < chosen.length) {
      const el = document.createElement('div');
      this.labelHost.append(el);
      this.savedTagPool.push(el);
    }
    this.savedTags = chosen.map((tag, i) => {
      const el = this.savedTagPool[i];
      const cls = `cad-measure-label mono${tag.text.startsWith('Σ') ? ' total' : ''}`;
      if (el.className !== cls) el.className = cls;
      if (el.textContent !== tag.text) el.textContent = tag.text;
      return { p: tag.p, el, d: tag.d };
    });
    for (let i = chosen.length; i < this.savedTagPool.length; i++) this.savedTagPool[i].style.display = 'none';
  }
}
/** Show an element at a CSS transform, or hide it (null); writes only what changed (each write costs style work). */
function place(el: HTMLElement, transform: string | null) {
  if (transform === null) { if (el.style.display !== 'none') el.style.display = 'none'; return; }
  if (el.style.display) el.style.display = '';
  // The browser may write a transform back differently (calc), so the last one set is remembered here.
  if (placed.get(el) !== transform) { placed.set(el, transform); el.style.transform = transform; }
}
const placed = new WeakMap<HTMLElement, string>();
