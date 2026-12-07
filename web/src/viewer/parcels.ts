// Cadastre parcels (C-KN) laid on the ground for the 3D view. The cadastre is 2D: its corners keep their exact x and
// y (float64 until the last step, which is relative to the project origin like everything in the scene); points are
// added along each straight edge (at most `step` apart, on the edge) so the line can follow the terrain; the height
// comes from the scans' ground surfaces (ground.bin), LIFT above it so the line does not flicker with ground points.
import type { GroundGrid } from './groundlookup';

export const LIFT = 0.05;
/** Densify step along the edges (metres). */
export const STEP = 1;

type XY = [number, number];

/** The ring with points added along its edges, corners exactly as given, closed (last point = first corner). */
export function densifyRing(ring: XY[], step = STEP): XY[] {
  if (ring.length < 2) return ring.slice();
  const closed = ring[0][0] === ring.at(-1)![0] && ring[0][1] === ring.at(-1)![1] ? ring : [...ring, ring[0]];
  const out: XY[] = [closed[0]];
  for (let k = 1; k < closed.length; k++) {
    const a = closed[k - 1], b = closed[k];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let i = 1; i < n; i++) out.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
    out.push(b);
  }
  return out;
}

/** The nearest cell with ground around cell (i, j), searching outwards up to `reach` cells; null if none. */
function nearestFinite(g: GroundGrid, i: number, j: number, reach = 64): number | null {
  const h = g.heights[j * g.nx + i];
  if (Number.isFinite(h)) return h;
  for (let r = 1; r <= reach; r++) {
    let best: number | null = null, bestD = Infinity;
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= g.nx || jj >= g.ny) continue;
      const v = g.heights[jj * g.nx + ii];
      const d = di * di + dj * dj;
      if (Number.isFinite(v) && d < bestD) { best = v; bestD = d; }
    }
    if (best !== null) return best;
  }
  return null;
}

/**
 * Height for a scene (x, y): the ground surface under it + LIFT; outside every surface (the margin around the clouds)
 * the nearest cell of the nearest surface; no surface (yet): `fallback`.
 */
export function makeHeight(grids: GroundGrid[], fallback: number): (x: number, y: number) => number {
  return (x, y) => {
    for (const g of grids) {
      const i = Math.floor((x - g.x0) / g.cell), j = Math.floor((y - g.y0) / g.cell);
      if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) continue;
      const z = g.heights[j * g.nx + i];
      if (Number.isFinite(z)) return z + LIFT;
    }
    let best: GroundGrid | null = null, bestD = Infinity;
    for (const g of grids) {
      const dx = Math.max(g.x0 - x, 0, x - (g.x0 + g.nx * g.cell)), dy = Math.max(g.y0 - y, 0, y - (g.y0 + g.ny * g.cell));
      const d = dx * dx + dy * dy;
      if (d < bestD) { best = g; bestD = d; }
    }
    if (!best) return fallback;
    const i = Math.min(best.nx - 1, Math.max(0, Math.floor((x - best.x0) / best.cell)));
    const j = Math.min(best.ny - 1, Math.max(0, Math.floor((y - best.y0) / best.cell)));
    const z = nearestFinite(best, i, j);
    return z === null ? fallback : z + LIFT;
  };
}

/** Line pieces (pairs of ends, scene coordinates relative to `origin`) of every ring of the parcels, on the ground. */
export function parcelSegments(parcels: { rings: XY[][] }[], origin: readonly number[], zAt: (x: number, y: number) => number, step = STEP): Float32Array {
  const out: number[] = [];
  for (const p of parcels) for (const ring of p.rings) {
    const pts = densifyRing(ring, step).map(([x, y]) => [x - origin[0], y - origin[1]] as XY);
    let prev: [number, number, number] | null = null;
    for (const [x, y] of pts) {
      const cur: [number, number, number] = [x, y, zAt(x, y)];
      if (prev) out.push(...prev, ...cur);
      prev = cur;
    }
  }
  return Float32Array.from(out);
}

/** Inside the parcel (even-odd over all its rings, so holes are outside). */
function insideRings(rings: XY[][], x: number, y: number): boolean {
  let inside = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Sample points (a grid of n × n cell centres) of the area inside the parcel; the one nearest `to`, or null. */
function sampleInside(p: { rings: XY[][] }, a: [number, number, number, number], to: XY, n: number): XY | null {
  let best: XY | null = null, bestD = Infinity;
  const w = (a[2] - a[0]) / n, hgt = (a[3] - a[1]) / n;
  if (!(w > 0) || !(hgt > 0)) return null;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x = a[0] + (i + 0.5) * w, y = a[1] + (j + 0.5) * hgt;
    if (!insideRings(p.rings, x, y)) continue;
    const d = (x - to[0]) ** 2 + (y - to[1]) ** 2;
    if (d < bestD) { best = [x, y]; bestD = d; }
  }
  return best;
}

/**
 * Where a parcel's number goes: the cadastre's own point when it lies near the clouds (`near`: scan extents grown by
 * the margin); otherwise a point inside the parcel and near the clouds (a big parcel whose own point is far away),
 * else inside the parcel as near the clouds as possible, else the cadastre's point.
 */
export function labelPoint(p: { rings: XY[][]; point: XY; box: [number, number, number, number] }, near: { min: number[]; max: number[] }[]): XY {
  const inBox = (b: { min: number[]; max: number[] }, x: number, y: number) => x >= b.min[0] && x <= b.max[0] && y >= b.min[1] && y <= b.max[1];
  if (near.some((b) => inBox(b, p.point[0], p.point[1]))) return p.point;
  for (const b of near) {
    const a: [number, number, number, number] = [Math.max(p.box[0], b.min[0]), Math.max(p.box[1], b.min[1]), Math.min(p.box[2], b.max[0]), Math.min(p.box[3], b.max[1])];
    // Nearest the middle of the clouds' area, so the number sits where you work.
    const hit = sampleInside(p, a, [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2], 16);
    if (hit) return hit;
  }
  if (near.length) {
    const b = near[0];
    const hit = sampleInside(p, p.box, [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2], 32);
    if (hit) return hit;
  }
  return p.point;
}

/**
 * One height for all parcels (owner: flat, not following the terrain): the median ground height (zAt, scene
 * coordinates) at their corners, so the flat outlines sit at the level of the site and the drawing.
 */
export function flatHeight(parcels: { rings: XY[][] }[], origin: readonly number[], zAt: (x: number, y: number) => number): number {
  const zs: number[] = [];
  for (const p of parcels) for (const ring of p.rings) for (const [x, y] of ring) zs.push(zAt(x - origin[0], y - origin[1]));
  if (!zs.length) return 0;
  zs.sort((a, b) => a - b);
  const m = zs.length >> 1;
  return zs.length % 2 ? zs[m] : (zs[m - 1] + zs[m]) / 2;
}
