// Geometry of the clipping box (pure, unit-tested). A box is a centre, a size along its own x/y/z and a yaw
// (rotation about the vertical axis), the same as the server's cleaning box (server/lib/clean.js).
export type V3 = [number, number, number];

// Own small vector helpers: this module stays import-free so Node runs its tests directly.
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);

export interface Box { center: V3; size: V3; yaw: number }

export const MIN_SIZE = 0.01; // metres: a side can't be pushed through its opposite

/** Box around extents (real coordinates), with a small margin so edge points stay inside. */
export function fitBox(extents: { min: V3; max: V3 }[]): Box | null {
  if (!extents.length) return null;
  const min = [0, 1, 2].map((k) => Math.min(...extents.map((e) => e.min[k]))) as V3;
  const max = [0, 1, 2].map((k) => Math.max(...extents.map((e) => e.max[k]))) as V3;
  return {
    center: [0, 1, 2].map((k) => (min[k] + max[k]) / 2) as V3,
    size: [0, 1, 2].map((k) => Math.max(MIN_SIZE, (max[k] - min[k]) * 1.002 + 0.02)) as V3,
    yaw: 0,
  };
}

/** The box's own axes in world space. */
export function boxAxes(yaw: number): [V3, V3, V3] {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [[c, s, 0], [-s, c, 0], [0, 0, 1]];
}

/** World → box-local coordinates (box units: metres along its own axes, centre at 0). */
export function toBoxLocal(box: Box, p: V3): V3 {
  const d = sub(p, box.center), [ax, ay, az] = boxAxes(box.yaw);
  return [dot(d, ax), dot(d, ay), dot(d, az)];
}

export function contains(box: Box, p: V3): boolean {
  const l = toBoxLocal(box, p);
  return l.every((v, k) => Math.abs(v) <= box.size[k] / 2);
}

export interface FaceHit { axis: 0 | 1 | 2; sign: 1 | -1; t: number; point: V3; normal: V3 }

/**
 * The face of the box a ray hits: the face it enters through, or (camera inside the box) the one it leaves through.
 */
export function rayFace(box: Box, origin: V3, dir: V3): FaceHit | null {
  const o = toBoxLocal(box, origin);
  const [ax, ay, az] = boxAxes(box.yaw);
  const d: V3 = [dot(dir, ax), dot(dir, ay), dot(dir, az)];
  let tEnter = -Infinity, tExit = Infinity, enterAxis = -1, exitAxis = -1, enterSign = 1, exitSign = 1;
  for (let k = 0; k < 3; k++) {
    const h = box.size[k] / 2;
    if (Math.abs(d[k]) < 1e-12) {
      if (Math.abs(o[k]) > h) return null;
      continue;
    }
    let t1 = (-h - o[k]) / d[k], t2 = (h - o[k]) / d[k];
    let s1 = -1, s2 = 1;
    if (t1 > t2) { [t1, t2] = [t2, t1]; [s1, s2] = [s2, s1]; }
    if (t1 > tEnter) { tEnter = t1; enterAxis = k; enterSign = s1; }
    if (t2 < tExit) { tExit = t2; exitAxis = k; exitSign = s2; }
  }
  if (tEnter > tExit || tExit < 0) return null;
  const inside = tEnter < 0;
  const axis = (inside ? exitAxis : enterAxis) as 0 | 1 | 2;
  const sign = (inside ? exitSign : enterSign) as 1 | -1;
  if (axis < 0) return null;
  const t = inside ? tExit : tEnter;
  const axes = boxAxes(box.yaw);
  return { axis, sign, t, point: add(origin, scale(dir, t)), normal: scale(axes[axis], sign) };
}

/** Parameter s of the point on the line p0 + n·s closest to the ray (origin, dir), or null if parallel. */
export function lineParam(origin: V3, dir: V3, p0: V3, n: V3): number | null {
  const w = sub(p0, origin);
  const a = dot(n, n), b = dot(n, dir), c = dot(dir, dir), d = dot(n, w), e = dot(dir, w);
  const den = a * c - b * b;
  if (Math.abs(den) < 1e-9 * a * c) return null;
  return (b * e - c * d) / den;
}

/** Where the ray meets the plane through p0 with normal n, or null (parallel or behind). */
export function planeHit(origin: V3, dir: V3, p0: V3, n: V3): V3 | null {
  const den = dot(dir, n);
  if (Math.abs(den) < 1e-9 * len(dir) * len(n)) return null;
  const t = dot(sub(p0, origin), n) / den;
  return t < 0 ? null : add(origin, scale(dir, t));
}

/** Drag a face: that side moves, the opposite one stays. */
export function moveFace(start: Box, axis: 0 | 1 | 2, normal: V3, delta: number): Box {
  const size = [...start.size] as V3;
  size[axis] = Math.max(MIN_SIZE, start.size[axis] + delta);
  const grow = size[axis] - start.size[axis];
  return { ...start, size, center: add(start.center, scale(normal, grow / 2)) };
}

/** The 4 vertical edges as [bottom, top] world points. */
export function verticalEdges(box: Box): [V3, V3][] {
  const [ax, ay] = boxAxes(box.yaw);
  const [hx, hy, hz] = box.size.map((s) => s / 2);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => {
    const base = add(box.center, add(scale(ax, i * hx), scale(ay, j * hy)));
    return [add(base, [0, 0, -hz]), add(base, [0, 0, hz])] as [V3, V3];
  });
}

/** Angle (about Z) of point p around the box centre. */
export function angleAround(box: Box, p: V3): number {
  return Math.atan2(p[1] - box.center[1], p[0] - box.center[0]);
}

/** Does the box touch an axis-aligned extent? Same rule as the server (server/lib/clean.js). */
export function boxTouchesExtent(box: Box, min: V3, max: V3): boolean {
  const r = Math.hypot(box.size[0], box.size[1]) / 2;
  return box.center[0] + r >= min[0] && box.center[0] - r <= max[0] &&
    box.center[1] + r >= min[1] && box.center[1] - r <= max[1] &&
    box.center[2] + box.size[2] / 2 >= min[2] && box.center[2] - box.size[2] / 2 <= max[2];
}
