// The objects near the cursor on screen. Hover highlighting and snapping projected every corner of every object on
// each mouse move (76 ms a move on an office PC with a 25 000-object base map). The index projects each object once
// for a camera position and drawing, keeps its box on screen in a grid of cells, and hands the pickers only the
// objects whose box comes within the pick radius of the cursor. Every pick and snap lies on its object within that
// radius, so the answer is the same as asking every object.

type V3 = [number, number, number];
interface Px { x: number; y: number }
interface Shape { type: string; geometry: { p?: V3; a?: V3; b?: V3; v?: V3[]; c?: V3; r?: number } }

/** Cell size of the grid (px). */
const CELL = 64;
/** Objects are filed this far beyond the edges of the view (more than any pick radius). */
const MARGIN = 64;

/** The points whose screen positions bound an object: its corners; a circle by the square around it in plan. */
export function screenPointsOf(e: Shape): V3[] {
  const g = e.geometry;
  if (g.p) return [g.p];
  if (g.a && g.b) return [g.a, g.b];
  if (g.v) return g.v;
  if (g.c && g.r != null) {
    const [x, y, z] = g.c, r = g.r;
    return [g.c, [x - r, y - r, z], [x + r, y - r, z], [x + r, y + r, z], [x - r, y + r, z]];
  }
  return [];
}

export class ScreenIndex<E> {
  private readonly list: readonly E[];
  /** minX, minY, maxX, maxY per object (NaN: not on screen). */
  private readonly boxes: Float64Array;
  private readonly cells = new Map<number, number[]>();
  private readonly seen: Uint32Array;
  private stamp = 0;

  constructor(list: readonly E[], pointsOf: (e: E) => V3[], project: (p: V3) => Px | null, view: { width: number; height: number }) {
    this.list = list;
    this.boxes = new Float64Array(list.length * 4).fill(NaN);
    this.seen = new Uint32Array(list.length);
    const lo = -MARGIN, hiX = view.width + MARGIN, hiY = view.height + MARGIN;
    for (let i = 0; i < list.length; i++) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      let behind = false;
      for (const p of pointsOf(list[i])) {
        const s = project(p);
        if (!s) { behind = true; continue; }
        if (s.x < x0) x0 = s.x; if (s.x > x1) x1 = s.x;
        if (s.y < y0) y0 = s.y; if (s.y > y1) y1 = s.y;
      }
      // Partly behind the camera: its visible part may run anywhere on screen (snaps.ts cuts it at the camera).
      if (behind && x0 <= x1) { x0 = lo; y0 = lo; x1 = hiX; y1 = hiY; }
      if (x0 > x1 || x1 < lo || y1 < lo || x0 > hiX || y0 > hiY) continue;
      this.boxes.set([x0, y0, x1, y1], i * 4);
      const cx0 = cellOf(Math.max(x0, lo)), cx1 = cellOf(Math.min(x1, hiX));
      const cy0 = cellOf(Math.max(y0, lo)), cy1 = cellOf(Math.min(y1, hiY));
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const k = key(cx, cy);
          const cell = this.cells.get(k);
          if (cell) cell.push(i); else this.cells.set(k, [i]);
        }
      }
    }
  }

  /** The objects whose box on screen is within r px of c, in the order given. */
  near(c: Px, r: number): E[] {
    const stamp = ++this.stamp;
    const hits: number[] = [];
    const b = this.boxes;
    for (let cy = cellOf(c.y - r); cy <= cellOf(c.y + r); cy++) {
      for (let cx = cellOf(c.x - r); cx <= cellOf(c.x + r); cx++) {
        for (const i of this.cells.get(key(cx, cy)) ?? []) {
          if (this.seen[i] === stamp) continue;
          this.seen[i] = stamp;
          const dx = Math.max(b[i * 4] - c.x, 0, c.x - b[i * 4 + 2]);
          const dy = Math.max(b[i * 4 + 1] - c.y, 0, c.y - b[i * 4 + 3]);
          if (dx * dx + dy * dy <= r * r) hits.push(i);
        }
      }
    }
    return hits.sort((x, y) => x - y).map((i) => this.list[i]);
  }
}

const cellOf = (v: number) => Math.floor(v / CELL);
const key = (cx: number, cy: number) => (cy + 8) * 65536 + (cx + 8);
