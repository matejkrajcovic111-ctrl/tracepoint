// Camera maths for 3Dsurvey/AutoCAD-style navigation, in Potree's conventions (kept from Potree 1.8):
// the view direction is (0,1,0) rotated by `pitch` about X, then by `yaw` about Z (Z up).
// Pure functions on plain [x, y, z] tuples, so they are tested without a browser.

export type V3 = [number, number, number];

export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);

export const PITCH_LIMIT = Math.PI / 2 - 0.01;

export function direction(yaw: number, pitch: number): V3 {
  return [-Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch)];
}
export function rightOf(yaw: number): V3 {
  return [Math.cos(yaw), Math.sin(yaw), 0];
}
export function upOf(yaw: number, pitch: number): V3 {
  return cross(rightOf(yaw), direction(yaw, pitch));
}

/** Rotate v about a unit axis by angle (Rodrigues). */
export function rotate(v: V3, axis: V3, angle: number): V3 {
  const c = Math.cos(angle), s = Math.sin(angle);
  return add(add(scale(v, c), scale(cross(axis, v), s)), scale(axis, dot(axis, v) * (1 - c)));
}

export interface Pose { position: V3; yaw: number; pitch: number }

/** Looking straight down (as far as the pitch limit allows). */
export const TOP_PITCH = -PITCH_LIMIT;

/** The top-locked pose: straight down at the spot `distance` ahead of the camera, same heading; a pose already
 *  looking straight down is returned as it is. */
export function topDown(pose: Pose, distance: number): Pose {
  if (Math.abs(pose.pitch - TOP_PITCH) < 1e-9) return pose;
  const d = direction(pose.yaw, pose.pitch);
  const target = add(pose.position, scale(d, distance));
  return { position: [target[0], target[1], target[2] + distance], yaw: pose.yaw, pitch: TOP_PITCH };
}

/** Orbit the camera rigidly about `pivot`: pitch about the camera's right axis, then yaw about world Z. */
export function orbit(pose: Pose, pivot: V3, dYaw: number, dPitch: number): Pose {
  const pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pose.pitch + dPitch));
  const dp = pitch - pose.pitch;
  let offset = sub(pose.position, pivot);
  offset = rotate(offset, rightOf(pose.yaw), dp);
  offset = rotate(offset, [0, 0, 1], dYaw);
  return { position: add(pivot, offset), yaw: pose.yaw + dYaw, pitch };
}

/** World units per screen pixel at `depth` (distance along the view direction). */
export function worldPerPixel(depth: number, fovDeg: number, heightPx: number): number {
  return (2 * Math.max(depth, 1e-6) * Math.tan((fovDeg * Math.PI) / 360)) / Math.max(heightPx, 1);
}

/** Move the camera so the scene follows the mouse by (dx, dy) pixels (screen y grows downwards). */
export function pan(pose: Pose, dxPx: number, dyPx: number, wpp: number): Pose {
  const move = add(scale(rightOf(pose.yaw), -dxPx * wpp), scale(upOf(pose.yaw, pose.pitch), dyPx * wpp));
  return { ...pose, position: add(pose.position, move) };
}

/**
 * Zoom towards `target`: each wheel step covers `step` of the remaining distance (in) or backs off by the same
 * ratio (out). Never comes closer than `minDistance`.
 */
export function zoom(pose: Pose, target: V3, steps: number, step = 0.18, minDistance = 0.05): Pose {
  const toTarget = sub(target, pose.position);
  const dist = len(toTarget);
  if (dist < 1e-9) return pose;
  const factor = Math.pow(1 - step, steps); // < 1 zooms in, > 1 zooms out
  const newDist = Math.max(minDistance, dist * factor);
  return { ...pose, position: sub(target, scale(toTarget, newDist / dist)) };
}

/** Depth of a world point along the view direction. */
export function depthOf(pose: Pose, p: V3): number {
  return dot(sub(p, pose.position), direction(pose.yaw, pose.pitch));
}

/** Pose `dist` from `target`, looking at it from the direction of `from` (double-click zoom). */
export function lookAt(from: V3, target: V3, dist: number): Pose {
  const d = sub(target, from);
  const l = len(d) || 1;
  const u: V3 = [d[0] / l, d[1] / l, d[2] / l];
  const pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, Math.asin(Math.max(-1, Math.min(1, u[2])))));
  const yaw = Math.atan2(-u[0], u[1]);
  const dir = direction(yaw, pitch);
  return { position: sub(target, scale(dir, dist)), yaw, pitch };
}

/** Smooth start and stop (cubic), t in 0..1. */
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Pose part-way from a to b (t 0..1): position along the straight line, yaw the short way round. */
export function blendPose(a: Pose, b: Pose, t: number): Pose {
  let dYaw = (b.yaw - a.yaw) % (2 * Math.PI);
  if (dYaw > Math.PI) dYaw -= 2 * Math.PI;
  if (dYaw < -Math.PI) dYaw += 2 * Math.PI;
  return {
    position: [0, 1, 2].map((k) => a.position[k] + (b.position[k] - a.position[k]) * t) as V3,
    yaw: a.yaw + dYaw * t,
    pitch: a.pitch + (b.pitch - a.pitch) * t,
  };
}
