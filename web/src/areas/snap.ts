// Drawing a work area: a click near another area's outline (as it shows on screen) takes that outline's exact plan
// coordinates, so neighbouring areas share their border exactly. Corners first, then edges. No imports: tested with
// node --test.

export type P2 = [number, number];
export type ScreenPt = { x: number; y: number };
/** An area outline: its plan corners and where each shows on screen (null: behind the camera). */
export interface Outline { plan: P2[]; screen: (ScreenPt | null)[] }
export interface AreaSnap { p: P2; kind: 'corner' | 'edge'; px: ScreenPt }

/** The snap for a cursor: a corner within radiusPx, else the nearest edge within it, else null. */
export function snapToAreas(cursor: ScreenPt, outlines: readonly Outline[], radiusPx = 10): AreaSnap | null {
  let corner: AreaSnap | null = null, cornerD = radiusPx;
  let edge: AreaSnap | null = null, edgeD = radiusPx;
  for (const { plan, screen } of outlines) {
    const n = Math.min(plan.length, screen.length);
    for (let i = 0; i < n; i++) {
      const a = screen[i];
      if (!a) continue;
      const d = Math.hypot(a.x - cursor.x, a.y - cursor.y);
      if (d <= cornerD) { cornerD = d; corner = { p: [plan[i][0], plan[i][1]], kind: 'corner', px: { x: a.x, y: a.y } }; }
      const j = (i + 1) % n, b = screen[j];
      if (!b) continue;
      const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((cursor.x - a.x) * dx + (cursor.y - a.y) * dy) / l2)) : 0;
      const q = { x: a.x + t * dx, y: a.y + t * dy };
      const de = Math.hypot(q.x - cursor.x, q.y - cursor.y);
      if (de <= edgeD) {
        edgeD = de;
        // The same fraction along the plan edge: exactly on it (screen and plan fractions differ a little under
        // perspective, which only moves the point along the shared border).
        const pa = plan[i], pb = plan[j];
        edge = { p: [pa[0] + t * (pb[0] - pa[0]), pa[1] + t * (pb[1] - pa[1])], kind: 'edge', px: q };
      }
    }
  }
  return corner ?? edge;
}
