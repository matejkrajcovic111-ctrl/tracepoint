// The numbers the Properties panel shows for the selection: count per type, 2D and 3D length, area of closed
// shapes in plan; for one polyline or line also Δh and the vertex count. Import-free (tested with node --test).

type V3 = [number, number, number];
interface Shape { type: string; geometry: { p?: V3; a?: V3; b?: V3; v?: V3[]; closed?: boolean; c?: V3; r?: number } }

export interface Summary {
  byType: Record<string, number>;
  /** Plan length of lines, polylines (closing side included) and circles. */
  length2d?: number;
  length3d?: number;
  /** Plan area of closed polylines and circles. */
  area?: number;
  /** One line or open polyline: height difference from the first to the last vertex. */
  dh?: number;
  /** One line or polyline: the vertex count. */
  vertices?: number;
}

/** Plan area of a ring (shoelace), relative to its first vertex to keep national-grid precision. */
function ringArea(v: V3[]) {
  let s = 0;
  const [ox, oy] = v[0];
  for (let i = 0; i < v.length; i++) {
    const a = v[i], b = v[(i + 1) % v.length];
    s += (a[0] - ox) * (b[1] - oy) - (b[0] - ox) * (a[1] - oy);
  }
  return Math.abs(s) / 2;
}

export function summarize(list: Iterable<Shape>): Summary {
  const out: Summary = { byType: {} };
  let l2 = 0, l3 = 0, area = 0, anyLength = false, anyArea = false;
  const runs: V3[][] = [];
  const all = [...list];
  for (const e of all) {
    out.byType[e.type] = (out.byType[e.type] ?? 0) + 1;
    const g = e.geometry;
    if (e.type === 'line' && g.a && g.b) runs.push([g.a, g.b]);
    if (e.type === 'polyline' && g.v && g.v.length > 1) {
      runs.push(g.closed && g.v.length > 2 ? [...g.v, g.v[0]] : g.v);
      if (g.closed && g.v.length > 2) { area += ringArea(g.v); anyArea = true; }
    }
    if (e.type === 'circle' && g.r) {
      l2 += 2 * Math.PI * g.r; l3 += 2 * Math.PI * g.r; anyLength = true;
      area += Math.PI * g.r * g.r; anyArea = true;
    }
  }
  for (const run of runs) {
    anyLength = true;
    for (let i = 1; i < run.length; i++) {
      const a = run[i - 1], b = run[i];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      l2 += d;
      l3 += Math.hypot(d, b[2] - a[2]);
    }
  }
  if (anyLength) { out.length2d = l2; out.length3d = l3; }
  if (anyArea) out.area = area;
  if (all.length === 1 && (all[0].type === 'line' || all[0].type === 'polyline')) {
    const g = all[0].geometry;
    const v = all[0].type === 'line' ? [g.a!, g.b!] : g.v ?? [];
    if (v.length > 1) {
      out.vertices = v.length;
      if (!g.closed) out.dh = v[v.length - 1][2] - v[0][2];
    }
  }
  return out;
}
