// Editing work areas: the outlines (plan corners, real coordinates) of the areas being changed. A corner another area
// has too (within 1 mm) is shared: it moves and goes with them, and a corner put into a shared edge goes into both
// areas, so neighbours keep their common border. Each operation returns only the areas it changed. No imports:
// tested with node --test.

export type P2 = [number, number];
export type Shapes = Map<number, P2[]>;
export interface CornerRef { id: number; index: number }

const near = (a: P2, b: P2, tol: number) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;

/** The corner and every other area's corner within tol of it (one per area: its nearest). */
export function linkedCorners(shapes: Shapes, id: number, index: number, tol = 0.001): CornerRef[] {
  const p = shapes.get(id)?.[index];
  if (!p) return [];
  const out: CornerRef[] = [{ id, index }];
  for (const [other, poly] of shapes) {
    if (other === id) continue;
    let best = -1, bestD = Infinity;
    poly.forEach((q, i) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d <= tol && d < bestD) { bestD = d; best = i; } });
    if (best >= 0) out.push({ id: other, index: best });
  }
  return out;
}

/** The corner (and the corners shared with it) moved to `to`. */
export function moveCorner(shapes: Shapes, id: number, index: number, to: P2): Shapes {
  const out: Shapes = new Map();
  for (const c of linkedCorners(shapes, id, index)) {
    const poly = (out.get(c.id) ?? shapes.get(c.id)!).slice();
    poly[c.index] = [to[0], to[1]];
    out.set(c.id, poly);
  }
  return out;
}

/** A new corner at `at` after corner `afterIndex`; also into every area that has the same edge (both ends shared). */
export function insertCorner(shapes: Shapes, id: number, afterIndex: number, at: P2): Shapes {
  const poly = shapes.get(id);
  if (!poly) return new Map();
  const a = poly[afterIndex], b = poly[(afterIndex + 1) % poly.length];
  const out: Shapes = new Map();
  for (const [other, q] of shapes) {
    let pos = -1;
    if (other === id) pos = afterIndex;
    else {
      const ia = q.findIndex((c) => near(c, a, 0.001)), ib = q.findIndex((c) => near(c, b, 0.001));
      if (ia < 0 || ib < 0) continue;
      if ((ia + 1) % q.length === ib) pos = ia;
      else if ((ib + 1) % q.length === ia) pos = ib;
      else continue;
    }
    const next = q.slice();
    next.splice(pos + 1, 0, [at[0], at[1]]);
    out.set(other, next);
  }
  return out;
}

/** The corner (and the corners shared with it) removed; null when an area would keep fewer than 3. */
export function deleteCorner(shapes: Shapes, id: number, index: number): Shapes | null {
  const out: Shapes = new Map();
  for (const c of linkedCorners(shapes, id, index)) {
    const poly = shapes.get(c.id)!;
    if (poly.length <= 3) return null;
    out.set(c.id, poly.filter((_, i) => i !== c.index));
  }
  return out;
}

/** Every corner moved by d (Move area). */
export function translate(poly: readonly P2[], d: P2): P2[] {
  return poly.map(([x, y]) => [x + d[0], y + d[1]] as P2);
}

/**
 * Corners that landed on their neighbouring corner (within 1 mm, as the server's check) merge: the duplicate goes.
 * merged: how many went; tooFew: an outline would keep fewer than 3 corners (the editor refuses that).
 */
export function collapse(shapes: Shapes): { shapes: Shapes; merged: number; tooFew: boolean } {
  const out: Shapes = new Map();
  let merged = 0, tooFew = false;
  for (const [id, poly] of shapes) {
    const kept = poly.filter((c, i) => i === 0 || !near(c, poly[i - 1], 0.001));
    while (kept.length > 1 && near(kept[0], kept[kept.length - 1], 0.001)) kept.pop();
    merged += poly.length - kept.length;
    if (kept.length < 3) tooFew = true;
    out.set(id, kept);
  }
  return { shapes: out, merged, tooFew };
}

/** Each corner's height from the stored outline's corner at the same place (1 mm); new corners get `fallback`. */
export function heightsByCorner(poly: readonly P2[], stored: readonly P2[], storedZ: readonly number[], fallback: number): number[] {
  return poly.map((c) => {
    const i = stored.findIndex((s) => near(s, c, 0.001));
    return i >= 0 ? storedZ[i] ?? fallback : fallback;
  });
}
