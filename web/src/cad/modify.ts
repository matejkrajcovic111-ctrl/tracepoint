// Geometry of the AutoCAD modify commands (move/rotate/scale/mirror, offset, trim, extend, break, join, explode,
// vertices). Pure and import-free, so it is tested with node --test. Everything works in plan;
// heights stay with their vertices and new vertices get the height interpolated along the piece they lie on.

export type V3 = [number, number, number];
export interface Geometry { p?: V3; a?: V3; b?: V3; v?: V3[]; closed?: boolean; c?: V3; r?: number }
export interface Shape { type: 'point' | 'line' | 'polyline' | 'circle'; geometry: Geometry }

const EPS = 1e-9;
const TAU = Math.PI * 2;
/** Arcs (trimmed circles) become polyline pieces of at most 5°. */
const STEP = Math.PI / 36;

const lerp = (a: V3, b: V3, u: number): V3 => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
const dist2d = (a: V3, b: V3) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const dist3d = (a: V3, b: V3) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
const cross = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;
const norm = (a: number) => ((a % TAU) + TAU) % TAU;

// ---- move, rotate, scale, mirror -----------------------------------------------------------------

export function rotatePoint(p: V3, base: V3, angle: number): V3 {
  const c = Math.cos(angle); const s = Math.sin(angle);
  const dx = p[0] - base[0]; const dy = p[1] - base[1];
  return [base[0] + dx * c - dy * s, base[1] + dx * s + dy * c, p[2]];
}

export const scalePoint = (p: V3, base: V3, f: number): V3 => [base[0] + (p[0] - base[0]) * f, base[1] + (p[1] - base[1]) * f, p[2]];

export function mirrorPoint(p: V3, a: V3, b: V3): V3 {
  const dx = b[0] - a[0]; const dy = b[1] - a[1];
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
  return [2 * (a[0] + dx * t) - p[0], 2 * (a[1] + dy * t) - p[1], p[2]];
}

/** Every coordinate through f; a circle's radius times |radiusScale| (SCALE). */
export function transformShape(s: Shape, f: (p: V3) => V3, radiusScale = 1): Shape {
  const g = s.geometry; const out: Geometry = { ...g };
  if (g.p) out.p = f(g.p);
  if (g.a) out.a = f(g.a);
  if (g.b) out.b = f(g.b);
  if (g.v) out.v = g.v.map(f);
  if (g.c) out.c = f(g.c);
  if (g.r !== undefined) out.r = g.r * Math.abs(radiusScale);
  return { type: s.type, geometry: out };
}

// ---- paths: a line or polyline walked by a parameter t = segment index + fraction ----------------

interface Path { v: V3[]; closed: boolean; line: boolean }

function pathOf(s: Shape): Path | null {
  const g = s.geometry;
  if (s.type === 'line' && g.a && g.b) return { v: [g.a, g.b], closed: false, line: true };
  if (s.type === 'polyline' && g.v && g.v.length >= 2) return { v: g.v, closed: !!g.closed && g.v.length > 2, line: false };
  return null;
}
const segCount = (p: Path) => (p.closed ? p.v.length : p.v.length - 1);
const vert = (p: Path, k: number) => p.v[((k % p.v.length) + p.v.length) % p.v.length];

function at(p: Path, t: number): V3 {
  const L = segCount(p);
  if (p.closed) t = ((t % L) + L) % L;
  const i = Math.min(Math.max(Math.floor(t), 0), L - 1);
  return lerp(vert(p, i), vert(p, i + 1), t - i);
}

/** Parameter of the point of the path nearest (in plan) to q. */
function project(p: Path, q: V3): number {
  let best = Infinity; let t = 0;
  for (let i = 0; i < segCount(p); i++) {
    const a = vert(p, i); const b = vert(p, i + 1);
    const dx = b[0] - a[0]; const dy = b[1] - a[1]; const l2 = dx * dx + dy * dy;
    const u = l2 ? Math.min(1, Math.max(0, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2)) : 0;
    const d = Math.hypot(a[0] + dx * u - q[0], a[1] + dy * u - q[1]);
    if (d < best - EPS) { best = d; t = i + u; }
  }
  return t;
}

function dedupe(pts: V3[]): V3[] {
  const out: V3[] = [];
  for (const q of pts) if (!out.length || dist3d(out[out.length - 1], q) > 1e-9) out.push(q);
  return out;
}

/** The path from parameter s forward to e (e may pass the end of a closed path). */
function sub(p: Path, s: number, e: number): V3[] {
  const pts = [at(p, s)];
  for (let k = Math.floor(s) + 1; k < e; k++) pts.push(vert(p, k));
  pts.push(at(p, e));
  return dedupe(pts);
}

function piece(p: Path, pts: V3[]): Shape | null {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += dist2d(pts[i - 1], pts[i]);
  if (pts.length < 2 || len < 1e-6) return null;
  if (p.line) return { type: 'line', geometry: { a: pts[0], b: pts[pts.length - 1] } };
  return { type: 'polyline', geometry: { v: pts, closed: false } };
}

// ---- cutting edges and boundaries ------------------------------------------------------------------

type Prim = { seg: [V3, V3] } | { circle: { c: V3; r: number } };

function prims(s: Shape): Prim[] {
  if (s.type === 'circle' && s.geometry.c && s.geometry.r) return [{ circle: { c: s.geometry.c, r: s.geometry.r } }];
  const p = pathOf(s);
  if (!p) return [];
  const out: Prim[] = [];
  for (let i = 0; i < segCount(p); i++) out.push({ seg: [vert(p, i), vert(p, i + 1)] });
  return out;
}

/** Parameters u along the line a→b (u in [lo, hi]) where it meets the primitive. */
function hits(a: V3, b: V3, prim: Prim, lo: number, hi: number): number[] {
  const dx = b[0] - a[0]; const dy = b[1] - a[1];
  if ('seg' in prim) {
    const [c, d] = prim.seg;
    const ex = d[0] - c[0]; const ey = d[1] - c[1];
    const den = cross(dx, dy, ex, ey);
    if (Math.abs(den) <= 1e-12 * Math.hypot(dx, dy) * Math.hypot(ex, ey)) return [];
    const u = cross(c[0] - a[0], c[1] - a[1], ex, ey) / den;
    const w = cross(c[0] - a[0], c[1] - a[1], dx, dy) / den;
    return u >= lo - EPS && u <= hi + EPS && w >= -EPS && w <= 1 + EPS ? [u] : [];
  }
  const { c, r } = prim.circle;
  const fx = a[0] - c[0]; const fy = a[1] - c[1];
  const A = dx * dx + dy * dy; const B = 2 * (fx * dx + fy * dy); const C = fx * fx + fy * fy - r * r;
  const disc = B * B - 4 * A * C;
  if (!A || disc < 0) return [];
  const sq = Math.sqrt(disc);
  return [(-B - sq) / (2 * A), (-B + sq) / (2 * A)].filter((u) => u >= lo - EPS && u <= hi + EPS);
}

const uniq = (xs: number[]) => xs.sort((a, b) => a - b).filter((x, i, all) => i === 0 || x - all[i - 1] > 1e-9);

function pathCuts(p: Path, cutters: Prim[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < segCount(p); i++) {
    for (const pr of cutters) for (const u of hits(vert(p, i), vert(p, i + 1), pr, 0, 1)) out.push(i + Math.min(1, Math.max(0, u)));
  }
  return uniq(out);
}

/** Angles where a circle meets the primitives. */
function circleCuts(c: V3, r: number, cutters: Prim[]): number[] {
  const out: number[] = [];
  for (const pr of cutters) {
    if ('seg' in pr) {
      for (const u of hits(pr.seg[0], pr.seg[1], { circle: { c, r } }, 0, 1)) {
        const q = lerp(pr.seg[0], pr.seg[1], u);
        out.push(norm(Math.atan2(q[1] - c[1], q[0] - c[0])));
      }
    } else {
      const o = pr.circle; const d = dist2d(c, o.c);
      if (d < EPS || d > r + o.r || d < Math.abs(r - o.r)) continue;
      const base = Math.atan2(o.c[1] - c[1], o.c[0] - c[0]);
      const half = Math.acos(Math.min(1, Math.max(-1, (r * r + d * d - o.r * o.r) / (2 * r * d))));
      out.push(norm(base - half), norm(base + half));
    }
  }
  return uniq(out);
}

/** Points of the arc from angle `from` counter-clockwise to `to` (to > from), at height z. */
function arcPts(c: V3, r: number, from: number, to: number, z = c[2]): V3[] {
  const n = Math.max(1, Math.ceil((to - from) / STEP - 1e-9));
  const out: V3[] = [];
  for (let i = 0; i <= n; i++) {
    const a = from + ((to - from) * i) / n;
    out.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), z]);
  }
  return out;
}

const angleOf = (c: V3, q: V3) => norm(Math.atan2(q[1] - c[1], q[0] - c[0]));
const arcShape = (c: V3, r: number, from: number, to: number): Shape => ({ type: 'polyline', geometry: { v: arcPts(c, r, from, to), closed: false } });

// ---- offset -----------------------------------------------------------------------------------------

function lineX(a1: V3, b1: V3, a2: V3, b2: V3): [number, number] | null {
  const dx = b1[0] - a1[0]; const dy = b1[1] - a1[1]; const ex = b2[0] - a2[0]; const ey = b2[1] - a2[1];
  const den = cross(dx, dy, ex, ey);
  if (Math.abs(den) <= 1e-12 * Math.hypot(dx, dy) * Math.hypot(ex, ey)) return null;
  const u = cross(a2[0] - a1[0], a2[1] - a1[1], ex, ey) / den;
  return [a1[0] + dx * u, a1[1] + dy * u];
}

/** OFFSET: the copy at distance d toward the side the click is on; null when it cannot be made. */
export function offsetShape(s: Shape, d: number, side: V3): Geometry | null {
  if (!(d > 0)) return null;
  if (s.type === 'circle') {
    const { c, r } = s.geometry as { c: V3; r: number };
    const nr = dist2d(c, side) > r ? r + d : r - d;
    return nr > 1e-9 ? { c, r: nr } : null;
  }
  const p0 = pathOf(s);
  if (!p0) return null;
  let v = dedupe(p0.v);
  if (p0.closed && v.length > 1 && dist3d(v[0], v[v.length - 1]) <= 1e-9) v = v.slice(0, -1);
  if (v.length < 2) return null;
  const p: Path = { ...p0, v, closed: p0.closed && v.length > 2 };
  const t = project(p, side); const i = Math.min(Math.floor(t), segCount(p) - 1);
  const a = vert(p, i); const b = vert(p, i + 1);
  const sgn = Math.sign(cross(b[0] - a[0], b[1] - a[1], side[0] - a[0], side[1] - a[1]));
  if (!sgn) return null;
  const segs = Array.from({ length: segCount(p) }, (_, k) => {
    const s0 = vert(p, k); const s1 = vert(p, k + 1);
    const len = dist2d(s0, s1);
    const nx = (-(s1[1] - s0[1]) / len) * sgn * d; const ny = ((s1[0] - s0[0]) / len) * sgn * d;
    return [[s0[0] + nx, s0[1] + ny, s0[2]], [s1[0] + nx, s1[1] + ny, s1[2]]] as [V3, V3];
  });
  const out: V3[] = v.map((q, k) => {
    const prev = p.closed ? segs[(k - 1 + segs.length) % segs.length] : segs[k - 1];
    const next = p.closed ? segs[k % segs.length] : segs[k];
    if (!prev) return next[0];
    if (!next) return prev[1];
    const x = lineX(prev[0], prev[1], next[0], next[1]);
    return x ? [x[0], x[1], q[2]] : next[0];
  });
  if (p.line) return { a: out[0], b: out[1] };
  return { v: out, closed: p.closed };
}

// ---- trim, extend, break -------------------------------------------------------------------------

/** TRIM (quick mode): the piece of s around the click, between the nearest cutting edges, goes. Returns what
 *  stays ([] = the whole object goes, as AutoCAD does when no edge crosses it) or null (nothing to trim). */
export function trimAt(s: Shape, cutters: Shape[], click: V3): Shape[] | null {
  const ps = cutters.flatMap(prims);
  if (s.type === 'circle') {
    const { c, r } = s.geometry as { c: V3; r: number };
    const cuts = circleCuts(c, r, ps);
    if (cuts.length < 2) return null;
    const th = angleOf(c, click);
    const b = cuts.find((x) => x > th) ?? cuts[0] + TAU;
    const a = [...cuts].reverse().find((x) => x < th) ?? cuts[cuts.length - 1] - TAU;
    return [arcShape(c, r, b, a + TAU)];
  }
  const p = pathOf(s);
  if (!p) return null;
  const L = segCount(p); const tc = project(p, click);
  const cuts = pathCuts(p, ps).filter((x) => p.closed || (x > 1e-9 && x < L - 1e-9));
  if (!cuts.length) return null;
  if (p.closed) {
    if (cuts.length < 2) return null;
    const b = cuts.find((x) => x > tc) ?? cuts[0] + L;
    const a = [...cuts].reverse().find((x) => x < tc) ?? cuts[cuts.length - 1] - L;
    const kept = piece(p, sub(p, b, a + L));
    return kept ? [kept] : [];
  }
  const a = [...cuts].reverse().find((x) => x < tc);
  const b = cuts.find((x) => x > tc);
  const out: Shape[] = [];
  if (a !== undefined) { const k = piece(p, sub(p, 0, a)); if (k) out.push(k); }
  if (b !== undefined) { const k = piece(p, sub(p, b, L)); if (k) out.push(k); }
  return out;
}

/** EXTEND: the end nearest the click runs on (slope kept) to the nearest boundary; null if none is ahead. */
export function extendEnd(s: Shape, boundaries: Shape[], click: V3): Geometry | null {
  const p = pathOf(s);
  if (!p || p.closed) return null;
  const n = p.v.length;
  const atEnd = dist2d(click, p.v[n - 1]) <= dist2d(click, p.v[0]);
  const end = atEnd ? p.v[n - 1] : p.v[0]; const prev = atEnd ? p.v[n - 2] : p.v[1];
  if (dist2d(prev, end) < 1e-9) return null;
  let best = Infinity;
  for (const pr of boundaries.flatMap(prims)) for (const u of hits(prev, end, pr, 1 + 1e-7, Infinity)) if (u > 1 + 1e-7 && u < best) best = u;
  if (best === Infinity) return null;
  const q = lerp(prev, end, best);
  if (p.line) return atEnd ? { a: p.v[0], b: q } : { a: q, b: p.v[1] };
  const v = [...p.v];
  v[atEnd ? n - 1 : 0] = q;
  return { v, closed: false };
}

/** BREAK: the part between the two points goes. A closed polyline loses the part from the 1st point forward to
 *  the 2nd, a circle the arc counter-clockwise from the 1st to the 2nd point (as AutoCAD). */
export function breakBetween(s: Shape, q1: V3, q2: V3): Shape[] | null {
  if (s.type === 'circle') {
    const { c, r } = s.geometry as { c: V3; r: number };
    const a1 = angleOf(c, q1); let a2 = angleOf(c, q2);
    if (Math.abs(a1 - a2) < 1e-9) return null;
    if (a2 < a1) a2 += TAU;
    return [arcShape(c, r, a2, a1 + TAU)];
  }
  const p = pathOf(s);
  if (!p) return null;
  const L = segCount(p); const t1 = project(p, q1); const t2 = project(p, q2);
  if (Math.abs(t1 - t2) < 1e-9) return null;
  if (p.closed) {
    const kept = piece(p, sub(p, t2, t1 > t2 ? t1 : t1 + L));
    return kept ? [kept] : [];
  }
  const lo = Math.min(t1, t2); const hi = Math.max(t1, t2);
  return [piece(p, sub(p, 0, lo)), piece(p, sub(p, hi, L))].filter((x): x is Shape => !!x);
}

/** The piece BREAK takes out between q1 and q2 (what the preview lights up); null when there is none. */
export function breakPart(s: Shape, q1: V3, q2: V3): V3[] | null {
  if (s.type === 'circle') {
    const { c, r } = s.geometry as { c: V3; r: number };
    const a1 = angleOf(c, q1); let a2 = angleOf(c, q2);
    if (Math.abs(a1 - a2) < 1e-9) return null;
    if (a2 < a1) a2 += TAU;
    return arcPts(c, r, a1, a2);
  }
  const p = pathOf(s);
  if (!p) return null;
  const L = segCount(p); const t1 = project(p, q1); const t2 = project(p, q2);
  if (Math.abs(t1 - t2) < 1e-9) return null;
  if (p.closed) return sub(p, t1, t2 > t1 ? t2 : t2 + L);
  return sub(p, Math.min(t1, t2), Math.max(t1, t2));
}

/** BREAKATPOINT: an open line/polyline becomes two; a closed polyline opens there; null when not possible. */
export function splitAt(s: Shape, q: V3): Shape[] | null {
  const p = pathOf(s);
  if (!p) return null;
  const L = segCount(p); const t = project(p, q);
  if (p.closed) {
    const kept = piece(p, sub(p, t, t + L));
    return kept ? [kept] : null;
  }
  if (t < 1e-9 || t > L - 1e-9) return null;
  const out = [piece(p, sub(p, 0, t)), piece(p, sub(p, t, L))].filter((x): x is Shape => !!x);
  return out.length === 2 ? out : null;
}

// ---- join, explode ----------------------------------------------------------------------------------

/** JOIN: lines and open polylines whose ends meet (within tol, in 3D) become polylines, closed when the chain
 *  closes. Each result names the indexes of the shapes it came from; a shape nothing joined stays as it was. */
export function joinChains(shapes: Shape[], tol = 0.005): { shape: Shape; from: number[] }[] {
  const runs = shapes.map((s) => { const p = pathOf(s); return p && !p.closed ? p.v : null; });
  const used = new Set<number>(); const out: { shape: Shape; from: number[] }[] = [];
  const near = (a: V3, b: V3) => dist3d(a, b) <= tol;
  shapes.forEach((s, i) => {
    if (used.has(i)) return;
    used.add(i);
    const r = runs[i];
    if (!r) { out.push({ shape: s, from: [i] }); return; }
    let chain = [...r]; const from = [i];
    for (let grew = true; grew;) {
      grew = false;
      runs.forEach((o, j) => {
        if (!o || used.has(j)) return;
        const head = chain[0]; const tail = chain[chain.length - 1]; const os = o[0]; const oe = o[o.length - 1];
        let add: V3[] | null = null; let front = false;
        if (near(tail, os)) add = o.slice(1);
        else if (near(tail, oe)) add = [...o].reverse().slice(1);
        else if (near(head, oe)) { add = o.slice(0, -1); front = true; } else if (near(head, os)) { add = [...o].reverse().slice(0, -1); front = true; }
        if (!add) return;
        chain = front ? [...add, ...chain] : [...chain, ...add];
        used.add(j); from.push(j); grew = true;
      });
    }
    if (from.length === 1) { out.push({ shape: s, from }); return; }
    let closed = false;
    if (chain.length > 3 && near(chain[0], chain[chain.length - 1])) { chain = chain.slice(0, -1); closed = true; }
    out.push({ shape: { type: 'polyline', geometry: { v: chain, closed } }, from });
  });
  return out;
}

export const joinShapes = (shapes: Shape[], tol = 0.005): Shape[] => joinChains(shapes, tol).map((j) => j.shape);

/** EXPLODE: a polyline becomes its lines; anything else stays. */
export function explode(s: Shape): Shape[] {
  const p = s.type === 'polyline' ? pathOf(s) : null;
  if (!p) return [s];
  const out: Shape[] = [];
  for (let i = 0; i < segCount(p); i++) {
    const a = vert(p, i); const b = vert(p, i + 1);
    if (dist3d(a, b) > 1e-9) out.push({ type: 'line', geometry: { a, b } });
  }
  return out;
}

// ---- vertices -------------------------------------------------------------------------------------

/** ADD VERTEX: a new vertex on the segment nearest `pick`, placed at `to` (where the pick projects onto the
 *  segment when `to` is left out); a line becomes a polyline. Null when it would double a vertex. */
export function addVertex(s: Shape, pick: V3, to?: V3): Geometry | null {
  const p = pathOf(s);
  if (!p) return null;
  const t = project(p, pick); const i = Math.min(Math.floor(t), segCount(p) - 1);
  const q = to ?? at(p, t);
  if (dist3d(q, vert(p, i)) < 1e-9 || dist3d(q, vert(p, i + 1)) < 1e-9) return null;
  const v = [...p.v];
  v.splice(i + 1, 0, q);
  return { v, closed: p.closed };
}

/** The vertex nearest the click goes; an open polyline keeps at least 2 vertices, a closed one 3. */
export function deleteVertex(s: Shape, click: V3): Geometry | null {
  if (s.type !== 'polyline' || !s.geometry.v) return null;
  const v = s.geometry.v; const closed = !!s.geometry.closed;
  if (v.length - 1 < (closed ? 3 : 2)) return null;
  let k = 0;
  v.forEach((q, i) => { if (dist2d(q, click) < dist2d(v[k], click)) k = i; });
  return { v: v.filter((_, i) => i !== k), closed };
}
