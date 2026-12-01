// Work areas in 3D (build step 5): every area is a see-through block in its own colour, from the lowest to the
// highest cloud point inside it, with its outline and "name · worker" floating above. In the cloud's "cut" scene,
// so the cloud hides what is behind it. Real coordinates go through view.toScene (relative to the project origin).
import {
  BufferGeometry, DoubleSide, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, ShapeUtils, Vector2,
} from 'three';
import type { Area } from '../api';
import type { PointView } from '../viewer/pointview';
import { blockOf } from './geom';

export class AreaBlocks {
  private readonly view: PointView;
  private readonly group = new Group();
  private readonly labelHost: HTMLElement;
  private labels: { el: HTMLElement; at: [number, number, number] }[] = [];
  private visible = true;
  private areas: Area[] = [];
  private hidden = new Set<number>();
  private defaultZ: [number, number] = [0, 10];

  constructor(view: PointView) {
    this.view = view;
    view.cut.add(this.group);
    this.labelHost = document.createElement('div');
    this.labelHost.className = 'area-labels';
    view.element.append(this.labelHost);
    view.onFrame(() => this.placeLabels());
  }

  /** Heights for areas whose cloud is not built yet (the scans' range). */
  setDefaultHeights(minZ: number, maxZ: number) { this.defaultZ = [minZ, maxZ]; this.set(this.areas); }

  setVisible(on: boolean) {
    this.visible = on;
    this.group.visible = on;
    this.labelHost.hidden = !on;
  }
  get shown() { return this.visible; }

  /** Areas whose block is hidden (the Work areas panel). */
  setHidden(ids: Iterable<number>) { this.hidden = new Set(ids); this.set(this.areas); }

  set(areas: Area[]) {
    this.areas = areas;
    for (const c of [...this.group.children]) {
      c.removeFromParent();
      const o = c as Mesh | LineSegments;
      o.geometry.dispose();
      (o.material as MeshBasicMaterial).dispose();
    }
    this.labels = [];
    this.labelHost.replaceChildren();
    for (const a of areas) if (!this.hidden.has(a.id)) this.add(a);
  }

  private add(a: Area) {
    const poly = a.polygon;
    if (poly.length < 3) return;
    const b = blockOf(poly, a.minZ ?? this.defaultZ[0], a.maxZ ?? this.defaultZ[1]);
    const sc = (x: number, y: number, z: number) => this.view.toScene([x, y, z]);
    // Walls and roof as triangles.
    const pos: number[] = [];
    const push = (x: number, y: number, z: number) => { const s = sc(x, y, z); pos.push(s.x, s.y, s.z); };
    for (const [p, q] of b.walls) {
      push(p[0], p[1], b.bottom); push(q[0], q[1], b.bottom); push(q[0], q[1], b.top);
      push(p[0], p[1], b.bottom); push(q[0], q[1], b.top); push(p[0], p[1], b.top);
    }
    const o = poly[0];
    for (const tri of ShapeUtils.triangulateShape(poly.map((p) => new Vector2(p[0] - o[0], p[1] - o[1])), [])) {
      for (const i of tri) push(poly[i][0], poly[i][1], b.top);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    const mesh = new Mesh(g, new MeshBasicMaterial({ color: a.color, transparent: true, opacity: 0.16, side: DoubleSide, depthWrite: false }));
    mesh.renderOrder = 5;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    // Outline: bottom and top rings and the corners.
    const lp: number[] = [];
    const seg = (x1: number, y1: number, z1: number, x2: number, y2: number, z2: number) => {
      const s = sc(x1, y1, z1), e = sc(x2, y2, z2);
      lp.push(s.x, s.y, s.z, e.x, e.y, e.z);
    };
    for (const [p, q] of b.walls) {
      seg(p[0], p[1], b.bottom, q[0], q[1], b.bottom);
      seg(p[0], p[1], b.top, q[0], q[1], b.top);
      seg(p[0], p[1], b.bottom, p[0], p[1], b.top);
    }
    const lg = new BufferGeometry();
    lg.setAttribute('position', new Float32BufferAttribute(lp, 3));
    const lines = new LineSegments(lg, new LineBasicMaterial({ color: a.color, transparent: true, opacity: 0.9 }));
    lines.renderOrder = 6;
    lines.frustumCulled = false;
    this.group.add(lines);
    // The label above the middle of the area.
    const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length, cy = poly.reduce((s, p) => s + p[1], 0) / poly.length;
    const el = document.createElement('div');
    el.className = 'area-label';
    el.style.setProperty('--area', a.color);
    el.textContent = a.workerName ? `${a.name} · ${a.workerName}` : a.name;
    this.labelHost.append(el);
    this.labels.push({ el, at: [cx, cy, b.top] });
  }

  private placeLabels() {
    if (!this.visible || !this.labels.length) return;
    const project = this.view.screenProjector();
    for (const l of this.labels) {
      const s = project(l.at);
      l.el.hidden = !s;
      if (s) l.el.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px) translate(-50%, -120%)`;
    }
  }

  dispose() {
    this.set([]);
    this.group.removeFromParent();
    this.labelHost.remove();
  }
}
