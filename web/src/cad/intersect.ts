// Intersection tool: where two lines cross in plan (3Dsurvey style), also on their extensions (two walls → the
// building corner). The height runs along the first line, extended linearly past its ends. Import-free (tested with
// node --test). Coordinates are real (national grid) values: the maths runs relative to the first line's start.

export type V3 = [number, number, number];
export type Intersection = { p: V3; onExtension: boolean } | { error: 'parallel' | 'far' };

/** Plan distance from (x, y) to segment a–b, both relative to the same origin. */
function toSegment(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
  return Math.hypot(ax + dx * t - x, ay + dy * t - y);
}

/**
 * The crossing in plan of the lines through segments `a` and `b`. `onExtension`: it lies outside one of the segments.
 * `parallel`: no crossing; `far`: farther than `maxDist` metres from both segments (nearly parallel lines).
 */
export function intersect(a: [V3, V3], b: [V3, V3], maxDist = 1000): Intersection {
  const [o, a2] = a;
  const rx = a2[0] - o[0], ry = a2[1] - o[1];
  const qx = b[0][0] - o[0], qy = b[0][1] - o[1];
  const sx = b[1][0] - b[0][0], sy = b[1][1] - b[0][1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9 * Math.hypot(rx, ry) * Math.hypot(sx, sy) || den === 0) return { error: 'parallel' };
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  const x = rx * t, y = ry * t;
  const da = toSegment(x, y, 0, 0, rx, ry), db = toSegment(x, y, qx, qy, qx + sx, qy + sy);
  if (da > maxDist && db > maxDist) return { error: 'far' };
  const ext = (v: number) => v < -1e-12 || v > 1 + 1e-12;
  return { p: [o[0] + x, o[1] + y, o[2] + (a2[2] - o[2]) * t], onExtension: ext(t) || ext(u) };
}
