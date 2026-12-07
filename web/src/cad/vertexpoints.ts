// Points at the vertices of lines and polylines, picking linework on screen, and the label shown at a point.
// Import-free (tested with node --test). Coordinates are real (national grid) values.

export type V3 = [number, number, number];
type Px = { x: number; y: number };

const TOL = 0.001; // a point within a millimetre of a vertex (in 3D) already marks it

/** The vertices that still need a point: each place once, none that already has a point. */
export function vertexPoints(vertices: readonly V3[], existing: readonly V3[], tol = TOL): V3[] {
  const out: V3[] = [];
  const near = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= tol;
  for (const v of vertices) {
    if (existing.some((p) => near(p, v)) || out.some((p) => near(p, v))) continue;
    out.push(v);
  }
  return out;
}

export interface Linework {
  id: number;
  type: string;
  geometry: { a?: V3; b?: V3; v?: V3[]; closed?: boolean };
}

/** Segments of a line or polyline (a closed polyline includes its closing segment). */
export function segmentsOfLinework(e: Linework): [V3, V3][] {
  const g = e.geometry;
  if (e.type === 'line' && g.a && g.b) return [[g.a, g.b]];
  if (e.type !== 'polyline' || !g.v) return [];
  const s: [V3, V3][] = [];
  for (let i = 1; i < g.v.length; i++) s.push([g.v[i - 1], g.v[i]]);
  if (g.closed && g.v.length > 2) s.push([g.v[g.v.length - 1], g.v[0]]);
  return s;
}

function distToSegment(p: Px, a: Px, b: Px) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** The line or polyline whose segment passes nearest the cursor on screen, within tolPx. */
export function pickLinework<E extends Linework>(entities: Iterable<E>, project: (p: V3) => Px | null, cursor: Px, tolPx = 8): E | null {
  let best: E | null = null;
  let bestD = tolPx;
  for (const e of entities) {
    for (const [a, b] of segmentsOfLinework(e)) {
      const pa = project(a);
      const pb = project(b);
      if (!pa || !pb) continue;
      const d = distToSegment(cursor, pa, pb);
      if (d <= bestD) { bestD = d; best = e; }
    }
  }
  return best;
}

/** The segment of `e` (a line, or one polyline segment) nearest the cursor on screen; null if none projects. */
export function pickSegment(e: Linework, project: (p: V3) => Px | null, cursor: Px): [V3, V3] | null {
  let best: [V3, V3] | null = null;
  let bestD = Infinity;
  for (const s of segmentsOfLinework(e)) {
    const pa = project(s[0]), pb = project(s[1]);
    if (!pa || !pb) continue;
    const d = distToSegment(cursor, pa, pb);
    if (d < bestD) { bestD = d; best = s; }
  }
  return best;
}

/** Round half up on the decimal value (like the TXT export). */
function fixed(v: number, places: number) {
  const k = 10 ** places;
  const r = Math.round(Number((Math.abs(v) * k).toPrecision(15))) / k;
  return (v < 0 && r !== 0 ? '-' : '') + r.toFixed(places);
}

export interface LabelParts { number: boolean; code: boolean; height: boolean }
const ALL: LabelParts = { number: true, code: true, height: true };

/** The label at a point: "number / code" and the height under it, each part only when switched on. */
export function pointLabel(props: { number?: number; code?: string }, p: V3, show: LabelParts = ALL): string[] {
  const top = [show.number && props.number != null ? String(props.number) : '', show.code && props.code ? props.code : '']
    .filter(Boolean).join(' / ');
  return [top, show.height ? fixed(p[2], 3) : ''].filter(Boolean);
}

/** The numbers the server will give my next `count` points: my highest live number + 1, + 2 … (null while I have
 *  none: my number block is chosen with my first point). */
export function nextNumbers(entities: Iterable<{ type: string; authorId: number | null; props: { number?: number } }>, userId: number, count: number): (number | null)[] {
  let top = 0;
  for (const e of entities) if (e.type === 'point' && e.authorId === userId && (e.props.number ?? 0) > top) top = e.props.number!;
  return Array.from({ length: count }, (_, i) => (top ? top + 1 + i : null));
}
