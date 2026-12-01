// The clipping box tool (as in 3Dsurvey and opcviewer's Bounding Box). Everything outside the box is hidden.
//   Right-drag a side            move that side
//   Right-drag a vertical edge   rotate the box (the edge lights up on hover)
//   Ctrl + right-drag            move the whole box
//   Ctrl + left-drag a side      slide the box along that side's direction
//   Ctrl + ↑/↓                   step the box up/down     (+ Shift: fine steps)
//   Ctrl + ←/→                   rotate the box           (+ Shift: fine steps)
// Geometry is in boxmath.ts (tested); this module draws the box and handles the mouse and keys.
import {
  BoxGeometry, BufferGeometry, DoubleSide, EdgesGeometry, Float32BufferAttribute, Group, Line, LineBasicMaterial,
  LineSegments, Mesh, MeshBasicMaterial, PlaneGeometry,
} from 'three';
import {
  angleAround, fitBox, lineParam, moveFace, planeHit, rayFace, verticalEdges, type Box, type FaceHit, type V3,
} from './boxmath';
import type { PointView } from './pointview';

const COLOR = 0x4c8dff;
const HILITE = 0xb7d1ff;
const EDGE_PX = 9;
const ROT_STEP = 5, ROT_FINE = 1; // degrees

type Drag =
  | { mode: 'face' | 'slide' | 'move'; hit: FaceHit; start: Box; s0: number }
  | { mode: 'rotate'; start: Box; grab: V3; a0: number | null; x0: number };

export class ClipBoxTool {
  box: Box | null = null;
  /** The box is drawn and editable; when false, the cut stays but the box is out of the way. */
  shown = false;
  private group = new Group();
  private faceMesh: Mesh;
  private edgeLine: Line;
  private drag: Drag | null = null;
  private listeners = new Set<() => void>();
  private modelHeight = 1;

  constructor(private view: PointView) {
    const frame = new LineSegments(new EdgesGeometry(new BoxGeometry(1, 1, 1)), new LineBasicMaterial({ color: COLOR }));
    const walls = new Mesh(new BoxGeometry(1, 1, 1),
      new MeshBasicMaterial({ color: COLOR, transparent: true, opacity: 0.07, side: DoubleSide, depthWrite: false }));
    this.faceMesh = new Mesh(new PlaneGeometry(1, 1),
      new MeshBasicMaterial({ color: HILITE, transparent: true, opacity: 0.28, side: DoubleSide, depthTest: false, depthWrite: false }));
    this.faceMesh.visible = false;
    this.group.add(frame, walls, this.faceMesh);
    this.group.visible = false;
    this.edgeLine = new Line(new BufferGeometry().setAttribute('position', new Float32BufferAttribute(new Float32Array(6), 3)),
      new LineBasicMaterial({ color: HILITE, depthTest: false }));
    this.edgeLine.visible = false;
    this.edgeLine.renderOrder = 10;
    this.faceMesh.renderOrder = 10;
    view.scene.add(this.group, this.edgeLine);

    view.addInterceptor((e) => this.onMouseDown(e));
    view.element.addEventListener('mousemove', (e) => this.onHover(e));
    addEventListener('keydown', (e) => this.onKey(e), true);
  }

  get active() { return !!this.box; }

  onChange(fn: () => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  /** Button: first click puts the box around everything; later clicks hide/show the box (the cut stays). */
  toggle() {
    if (!this.box) { this.reset(); return; }
    this.setShown(!this.shown);
  }

  /** Box back around all visible scans. */
  reset() {
    const extents = this.view.visibleExtents();
    const box = fitBox(extents);
    if (!box) return;
    this.modelHeight = box.size[2];
    this.shown = true;
    this.set(box);
  }

  /** Remove the box and the cut. */
  off() {
    this.endDrag();
    this.box = null;
    this.shown = false;
    this.view.setClip(null);
    this.sync();
  }

  setShown(v: boolean) {
    if (!this.box) return;
    this.shown = v;
    if (!v) this.endDrag();
    this.sync();
  }

  private set(box: Box) {
    this.box = box;
    this.view.setClip(box);
    this.sync();
  }

  private sync() {
    const b = this.box;
    this.group.visible = !!b && this.shown;
    if (b) {
      this.group.position.copy(this.view.toScene(b.center));
      this.group.rotation.set(0, 0, b.yaw);
      this.group.scale.set(b.size[0], b.size[1], b.size[2]);
      this.group.updateMatrixWorld(true);
    }
    if (!this.group.visible) { this.faceMesh.visible = false; this.edgeLine.visible = false; }
    for (const fn of this.listeners) fn();
  }

  // ---- picking the box ------------------------------------------------------------------------
  private local(e: MouseEvent) {
    const r = this.view.element.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private face(e: MouseEvent): FaceHit | null {
    if (!this.box) return null;
    const p = this.local(e), ray = this.view.rayAt(p.x, p.y);
    return rayFace(this.box, ray.origin, ray.dir);
  }

  /** The vertical edge under the cursor (within a few pixels): its grab point in real coordinates. */
  private edge(e: MouseEvent): { a: V3; b: V3; point: V3 } | null {
    if (!this.box) return null;
    const p = this.local(e);
    let best: { a: V3; b: V3; point: V3; d: number } | null = null;
    for (const [a, b] of verticalEdges(this.box)) {
      const sa = this.view.toScreen(a), sb = this.view.toScreen(b);
      if (!sa || !sb) continue;
      const vx = sb.x - sa.x, vy = sb.y - sa.y, l2 = vx * vx + vy * vy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - sa.x) * vx + (p.y - sa.y) * vy) / l2));
      const d = Math.hypot(sa.x + vx * t - p.x, sa.y + vy * t - p.y);
      if (d <= EDGE_PX && (!best || d < best.d)) {
        best = { a, b, d, point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t] };
      }
    }
    return best;
  }

  private showFace(hit: FaceHit | null) {
    this.faceMesh.visible = !!hit;
    if (!hit) return;
    // In the unit cube: the face plane sits at ±0.5 on its axis, turned to face along it.
    this.faceMesh.position.set(0, 0, 0);
    this.faceMesh.position.setComponent(hit.axis, hit.sign * 0.5);
    this.faceMesh.rotation.set(hit.axis === 1 ? Math.PI / 2 : 0, hit.axis === 0 ? Math.PI / 2 : 0, 0);
  }

  private showEdge(edge: { a: V3; b: V3 } | null) {
    this.edgeLine.visible = !!edge;
    if (!edge) return;
    const a = this.view.toScene(edge.a), b = this.view.toScene(edge.b);
    const attr = this.edgeLine.geometry.getAttribute('position') as Float32BufferAttribute;
    attr.setXYZ(0, a.x, a.y, a.z); attr.setXYZ(1, b.x, b.y, b.z);
    attr.needsUpdate = true;
    this.edgeLine.geometry.computeBoundingSphere();
  }

  // ---- mouse --------------------------------------------------------------------------------
  private onMouseDown(e: MouseEvent): boolean {
    if (e.type !== 'mousedown' || !this.box || !this.shown || this.drag) return false;
    let mode: 'face' | 'slide' | 'move' | null = null;
    if (e.button === 2) mode = e.ctrlKey ? 'move' : 'face';
    else if (e.button === 0 && e.ctrlKey) mode = 'slide';
    if (!mode) return false;
    const start: Box = { center: [...this.box.center], size: [...this.box.size], yaw: this.box.yaw };
    const edge = mode === 'face' ? this.edge(e) : null;
    if (edge) {
      const ray = this.rayOf(e);
      const hit = planeHit(ray.origin, ray.dir, edge.point, [0, 0, 1]);
      this.drag = { mode: 'rotate', start, grab: edge.point, a0: hit ? angleAround(start, hit) : null, x0: e.clientX };
      this.showFace(null);
      this.showEdge(edge);
    } else {
      const hit = this.face(e);
      if (!hit) return false; // not on the box: leave it to navigation
      const ray = this.rayOf(e);
      this.drag = { mode, hit, start, s0: lineParam(ray.origin, ray.dir, hit.point, hit.normal) ?? 0 };
      this.showFace(hit);
    }
    addEventListener('mousemove', this.onDragMove, true);
    addEventListener('mouseup', this.onDragEnd, true);
    return true;
  }

  private rayOf(e: MouseEvent) { const p = this.local(e); return this.view.rayAt(p.x, p.y); }

  private onDragMove = (e: MouseEvent) => {
    const d = this.drag;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const ray = this.rayOf(e);
    if (d.mode === 'rotate') {
      const hit = d.a0 === null ? null : planeHit(ray.origin, ray.dir, d.grab, [0, 0, 1]);
      // Too side-on to read an angle off the ground plane: sideways mouse movement turns the box.
      const yaw = hit && d.a0 !== null ? d.start.yaw + (angleAround(d.start, hit) - d.a0) : d.start.yaw + (e.clientX - d.x0) * 0.4 * Math.PI / 180;
      this.set({ ...d.start, yaw });
      const edge = verticalEdges(this.box!).map(([a, b]) => ({ a, b }))
        .sort((p, q) => Math.hypot(p.a[0] - d.grab[0], p.a[1] - d.grab[1]) - Math.hypot(q.a[0] - d.grab[0], q.a[1] - d.grab[1]))[0];
      this.showEdge(edge);
      return;
    }
    const h = d.hit;
    if (d.mode === 'move') {
      const q = planeHit(ray.origin, ray.dir, h.point, h.normal);
      if (!q) return;
      this.set({ ...d.start, center: [d.start.center[0] + q[0] - h.point[0], d.start.center[1] + q[1] - h.point[1], d.start.center[2] + q[2] - h.point[2]] });
    } else {
      const s = lineParam(ray.origin, ray.dir, h.point, h.normal);
      if (s === null) return;
      const delta = s - d.s0;
      if (d.mode === 'slide') {
        this.set({ ...d.start, center: [0, 1, 2].map((k) => d.start.center[k] + h.normal[k] * delta) as V3 });
      } else {
        this.set(moveFace(d.start, h.axis, h.normal, delta));
      }
    }
    this.showFace(this.drag && this.drag.mode !== 'rotate' ? this.drag.hit : null);
  };

  private onDragEnd = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    this.endDrag();
  };

  private endDrag() {
    if (!this.drag) return;
    this.drag = null;
    removeEventListener('mousemove', this.onDragMove, true);
    removeEventListener('mouseup', this.onDragEnd, true);
    this.showFace(null);
    this.showEdge(null);
  }

  private onHover(e: MouseEvent) {
    if (!this.box || !this.shown || this.drag) return;
    if (e.buttons) { this.showFace(null); this.showEdge(null); return; }
    const edge = this.edge(e);
    this.showEdge(edge);
    this.showFace(edge ? null : this.face(e));
  }

  // ---- keys ---------------------------------------------------------------------------------
  private onKey(e: KeyboardEvent) {
    if (!this.box || !this.shown || !e.ctrlKey || e.altKey || e.metaKey) return;
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    e.preventDefault();
    e.stopPropagation();
    const b = this.box;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      // One step = the box's own height, so a thin slice walks through the model; capped at 5 % of the model.
      let step = Math.min(b.size[2], this.modelHeight * 0.05);
      if (e.shiftKey) step /= 10;
      this.set({ ...b, center: [b.center[0], b.center[1], b.center[2] + (e.key === 'ArrowUp' ? 1 : -1) * step] });
    } else {
      const deg = e.shiftKey ? ROT_FINE : ROT_STEP;
      this.set({ ...b, yaw: b.yaw + (e.key === 'ArrowLeft' ? 1 : -1) * deg * Math.PI / 180 });
    }
  }
}
