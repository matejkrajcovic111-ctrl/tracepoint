// Work areas in the browser: which objects show in an area view (same rule as the server's
// lib/areas.js), the colour palette and the shape of an area's 3D block. Import-free, tested with node --test.

export type P2 = [number, number];
type V3 = [number, number, number];
interface Shape { type: string; geometry: { p?: V3; a?: V3; b?: V3; v?: V3[]; closed?: boolean; c?: V3; r?: number } }

/** Blue, green, orange, purple, pink, teal, yellow, red, indigo, lime. */
export const AREA_COLORS = ['#3b82f6', '#22c55e', '#f97316', '#a855f7', '#ec4899', '#14b8a6', '#eab308', '#ef4444', '#6366f1', '#84cc16'];

/** The first palette colour no area uses yet (the palette starts over when all are taken). */
export function nextColor(used: readonly string[]): string {
  const taken = new Set(used.map((c) => c.toLowerCase()));
  return AREA_COLORS.find((c) => !taken.has(c)) ?? AREA_COLORS[used.length % AREA_COLORS.length];
}

const orient = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
function distToSegment(p: P2, a: P2, b: P2) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
const edges = (poly: P2[]): [P2, P2][] => poly.map((a, i) => [a, poly[(i + 1) % poly.length]]);
function segmentsMeet(a: P2, b: P2, c: P2, d: P2) {
  const d1 = orient(c, d, a), d2 = orient(c, d, b), d3 = orient(a, b, c), d4 = orient(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return distToSegment(a, c, d) <= 1e-9 || distToSegment(b, c, d) <= 1e-9 || distToSegment(c, a, b) <= 1e-9 || distToSegment(d, a, b) <= 1e-9;
}

export function insidePolygon(poly: P2[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside || edges(poly).some(([a, b]) => distToSegment([x, y], a, b) <= 1e-6);
}

/** A vertex inside the area, or a segment (or circle) crossing its border. */
export function entityTouches(poly: P2[], e: Shape): boolean {
  const g = e.geometry;
  if (e.type === 'point') return !!g.p && insidePolygon(poly, g.p[0], g.p[1]);
  if (e.type === 'circle') {
    if (!g.c || g.r == null) return false;
    const c = g.c, r = g.r;
    if (insidePolygon(poly, c[0], c[1])) return true;
    return edges(poly).some(([a, b]) => distToSegment([c[0], c[1]], a, b) <= r) && poly.some((p) => Math.hypot(p[0] - c[0], p[1] - c[1]) >= r);
  }
  const v = e.type === 'line' ? (g.a && g.b ? [g.a, g.b] : []) : g.v ?? [];
  if (v.some((p) => insidePolygon(poly, p[0], p[1]))) return true;
  const segs: [P2, P2][] = v.slice(1).map((p, i) => [[v[i][0], v[i][1]], [p[0], p[1]]]);
  if (e.type === 'polyline' && g.closed && v.length > 2) segs.push([[v[v.length - 1][0], v[v.length - 1][1]], [v[0][0], v[0][1]]]);
  return segs.some(([a, b]) => edges(poly).some(([c, d]) => segmentsMeet(a, b, c, d)));
}

/** Does an object show in an area view: drawn in it, or drawn in the whole project and touching it. */
export function showsInArea(area: { id: number; polygon: P2[] }, e: Shape & { areaId?: number | null }): boolean {
  return e.areaId === area.id || (e.areaId == null && entityTouches(area.polygon, e));
}

/** The 3D block of an area: bottom and top height (at least 1 m apart) and its wall corners. */
export function blockOf(poly: P2[], minZ: number, maxZ: number): { bottom: number; top: number; walls: [P2, P2][] } {
  let bottom = Math.min(minZ, maxZ), top = Math.max(minZ, maxZ);
  if (top - bottom < 1) { const mid = (top + bottom) / 2; bottom = mid - 0.5; top = mid + 0.5; }
  return { bottom, top, walls: edges(poly) };
}

/** The box to fit the view to in an area view: the polygon's plan box and the height range of the scans it touches
 *  (0 when no scan does). */
export function areaExtent(poly: P2[], minZ: number | null, maxZ: number | null): { min: V3; max: V3 } {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  return { min: [Math.min(...xs), Math.min(...ys), minZ ?? 0], max: [Math.max(...xs), Math.max(...ys), maxZ ?? 0] };
}

/** Does a scan reach an area: its plan box touches the area's (the server's extentTouches); not converted: no. */
export function scanTouchesArea(scan: { min?: number[] | null; max?: number[] | null }, poly: P2[]): boolean {
  if (!scan.min || !scan.max) return false;
  const { min, max } = areaExtent(poly, 0, 0);
  return scan.min[0] <= max[0] && scan.max[0] >= min[0] && scan.min[1] <= max[1] && scan.max[1] >= min[1];
}
