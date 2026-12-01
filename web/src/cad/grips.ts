// Selecting drawn objects on screen and editing them with grips: a grip on every vertex, on a point and on a
// circle's centre. Points that sit on a moved vertex go along with it. Import-free (tested with node --test).
// Coordinates are real (national grid) values.

export type V3 = [number, number, number];
type Px = { x: number; y: number };
type Project = (p: V3) => Px | null;

export interface Editable {
  id: number;
  type: string;
  geometry: { p?: V3; a?: V3; b?: V3; v?: V3[]; closed?: boolean; c?: V3; r?: number };
}

export interface Grip { id: number; kind: 'vertex' | 'center'; index: number; p: V3 }

const TOL = 0.001; // a point within a millimetre of a vertex sits on it

export function gripsOf(e: Editable): Grip[] {
  const g = e.geometry;
  const out: Grip[] = [];
  const vertex = (index: number, p: V3) => out.push({ id: e.id, kind: 'vertex', index, p });
  if (e.type === 'point' && g.p) vertex(0, g.p);
  else if (e.type === 'circle' && g.c) out.push({ id: e.id, kind: 'center', index: 0, p: g.c });
  else if (e.type === 'line' && g.a && g.b) { vertex(0, g.a); vertex(1, g.b); }
  else if (e.type === 'polyline' && g.v) g.v.forEach((p, i) => vertex(i, p));
  return out;
}

/** The object's new geometry after its grip is moved to `to`. */
export function moveGrip(e: Editable, grip: Grip, to: V3): Editable['geometry'] {
  const g = e.geometry;
  if (e.type === 'point') return { p: to };
  if (e.type === 'circle') return { c: to, r: g.r };
  if (e.type === 'line') return grip.index === 0 ? { a: to, b: g.b } : { a: g.a, b: to };
  const v = g.v!.map((p) => [...p] as V3);
  v[grip.index] = to;
  return { v, closed: !!g.closed };
}

/** The points that sit on `at` (within a millimetre, in 3D). */
export function pointsAt<E extends Editable>(entities: Iterable<E>, at: V3): E[] {
  const out: E[] = [];
  for (const e of entities) {
    const p = e.type === 'point' ? e.geometry.p : undefined;
    if (p && Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]) <= TOL) out.push(e);
  }
  return out;
}

/** When a line or polyline vertex moves, the points on it move onto its new place. */
export function followers(entities: Iterable<Editable>, e: Editable, grip: Grip, to: V3): { id: number; geometry: { p: V3 } }[] {
  if (e.type !== 'line' && e.type !== 'polyline') return [];
  return pointsAt(entities, grip.p).filter((p) => p.id !== e.id).map((p) => ({ id: p.id, geometry: { p: to } }));
}

function distToSegment(p: Px, a: Px, b: Px) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** The grip nearest the cursor, within tolPx. */
export function pickGrip(grips: readonly Grip[], project: Project, cursor: Px, tolPx = 8): Grip | null {
  let best: Grip | null = null;
  let bestD = tolPx;
  for (const g of grips) {
    const s = project(g.p);
    if (!s) continue;
    const d = Math.hypot(s.x - cursor.x, s.y - cursor.y);
    if (d <= bestD) { bestD = d; best = g; }
  }
  return best;
}

/** The pieces an object is seen as on screen (a circle as 48 chords). */
function outline(e: Editable): [V3, V3][] {
  const g = e.geometry;
  if (e.type === 'line' && g.a && g.b) return [[g.a, g.b]];
  if (e.type === 'polyline' && g.v) {
    const s: [V3, V3][] = [];
    for (let i = 1; i < g.v.length; i++) s.push([g.v[i - 1], g.v[i]]);
    if (g.closed && g.v.length > 2) s.push([g.v[g.v.length - 1], g.v[0]]);
    return s;
  }
  if (e.type === 'circle' && g.c && g.r) {
    const s: [V3, V3][] = [];
    const at = (k: number): V3 => [g.c![0] + g.r! * Math.cos((k / 48) * Math.PI * 2), g.c![1] + g.r! * Math.sin((k / 48) * Math.PI * 2), g.c![2]];
    for (let k = 0; k < 48; k++) s.push([at(k), at(k + 1)]);
    return s;
  }
  return [];
}

/** The object under the cursor (within tolPx). A point wins over linework it sits on. */
export function pickEntity<E extends Editable>(entities: Iterable<E>, project: Project, cursor: Px, tolPx = 8): E | null {
  let bestPoint: E | null = null;
  let pointD = tolPx;
  let bestLine: E | null = null;
  let lineD = tolPx;
  for (const e of entities) {
    if (e.type === 'point') {
      const s = e.geometry.p ? project(e.geometry.p) : null;
      if (!s) continue;
      const d = Math.hypot(s.x - cursor.x, s.y - cursor.y);
      if (d <= pointD) { pointD = d; bestPoint = e; }
      continue;
    }
    for (const [a, b] of outline(e)) {
      const pa = project(a);
      const pb = project(b);
      if (!pa || !pb) continue;
      const d = distToSegment(cursor, pa, pb);
      if (d <= lineD) { lineD = d; bestLine = e; }
    }
  }
  return bestPoint ?? bestLine;
}
