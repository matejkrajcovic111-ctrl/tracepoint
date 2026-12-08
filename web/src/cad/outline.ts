// The outline of a Volume or Area measurement (clicked corners, closed): the preview while clicking, the plan area
// and the perimeter. Relative to the first corner, so national-grid values stay exact.
type V3 = [number, number, number];

/** The lines to show: the corners so far, then through the cursor back to the first corner. */
export function outlineSegments(pts: readonly V3[], cursor: V3 | null): [V3, V3][] {
  const segs: [V3, V3][] = [];
  for (let i = 1; i < pts.length; i++) segs.push([pts[i - 1], pts[i]]);
  if (!pts.length || !cursor) return segs;
  segs.push([pts[pts.length - 1], cursor]);
  if (pts.length >= 2) segs.push([cursor, pts[0]]);
  return segs;
}

/** Plan area (m²) of the closed outline; 0 with fewer than 3 corners. */
export function planArea(pts: readonly V3[]): number {
  if (pts.length < 3) return 0;
  const [x0, y0] = pts[0];
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += (pts[j][0] - x0 + pts[i][0] - x0) * (pts[j][1] - y0 - (pts[i][1] - y0));
  return Math.abs(s / 2);
}

/** Plan length (m) round the closed outline. */
export function perimeter2d(pts: readonly V3[]): number {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
  return pts.length < 2 ? 0 : s;
}
