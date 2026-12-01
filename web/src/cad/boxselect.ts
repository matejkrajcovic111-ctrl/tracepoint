// Window and crossing selection: which objects a screen box picks. Left to right is a window (objects entirely
// inside), right to left a crossing (inside or touching). Import-free (tested with node --test).

type V3 = [number, number, number];
type Px = { x: number; y: number };
interface Shape { id: number; type: string; geometry: { p?: V3; a?: V3; b?: V3; v?: V3[]; closed?: boolean; c?: V3; r?: number } }

const CIRCLE_STEPS = 72;

/** The outline of an object as a list of runs of points (real coordinates). */
function outline(e: Shape): V3[] {
  const g = e.geometry;
  if (e.type === 'point' && g.p) return [g.p];
  if (e.type === 'line' && g.a && g.b) return [g.a, g.b];
  if (e.type === 'polyline' && g.v) return g.closed && g.v.length > 2 ? [...g.v, g.v[0]] : g.v;
  if (e.type === 'circle' && g.c && g.r) {
    const out: V3[] = [];
    for (let i = 0; i <= CIRCLE_STEPS; i++) {
      const a = (i / CIRCLE_STEPS) * 2 * Math.PI;
      out.push([g.c[0] + g.r * Math.cos(a), g.c[1] + g.r * Math.sin(a), g.c[2]]);
    }
    return out;
  }
  return [];
}

/** Does the segment a–b meet the box (Liang–Barsky)? */
function segmentMeets(a: Px, b: Px, x0: number, y0: number, x1: number, y1: number) {
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - x0], [dx, x1 - a.x], [-dy, a.y - y0], [dy, y1 - a.y]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return true;
}

/** The objects a box from `from` to `to` (screen px) picks, and whether it is a crossing. */
export function boxPick(entities: Iterable<Shape>, project: (p: V3) => Px | null, from: Px, to: Px): { ids: number[]; crossing: boolean } {
  const crossing = to.x < from.x;
  const x0 = Math.min(from.x, to.x), x1 = Math.max(from.x, to.x);
  const y0 = Math.min(from.y, to.y), y1 = Math.max(from.y, to.y);
  const inside = (s: Px) => s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1;
  const ids: number[] = [];
  for (const e of entities) {
    const pts = outline(e).map(project);
    if (!pts.length) continue;
    let hit: boolean;
    if (!crossing) hit = pts.every((s) => s !== null && inside(s));
    else {
      hit = pts.some((s) => s !== null && inside(s));
      for (let i = 1; !hit && i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        if (a && b && segmentMeets(a, b, x0, y0, x1, y1)) hit = true;
      }
    }
    if (hit) ids.push(e.id);
  }
  return { ids, crossing };
}

/** The selection after a click or box: plain replaces it, Shift adds, Ctrl removes. */
export function selectionAfter(current: Iterable<number>, ids: number[], mode: 'replace' | 'add' | 'remove'): number[] {
  if (mode === 'replace') return [...new Set(ids)];
  const out = new Set(current);
  for (const id of ids) if (mode === 'add') out.add(id); else out.delete(id);
  return [...out];
}
