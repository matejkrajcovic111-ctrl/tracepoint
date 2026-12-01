// Drawing constraints: the locked height's plane (Q-Lock without a cloud under the cursor), F8 (90° to the previous
// segment in plan) and typed lengths (plan distance toward the cursor). Import-free (tested with node --test).
// Coordinates are real (national grid) values.

export type V3 = [number, number, number];
/** z = z0 + a·(x − x0) + b·(y − y0) */
export interface Plane { x0: number; y0: number; z0: number; a: number; b: number }

export const planeZ = (pl: Plane, x: number, y: number) => pl.z0 + pl.a * (x - pl.x0) + pl.b * (y - pl.y0);

/** Where a ray (from the camera through the cursor) meets the plane in front of it, or null. */
export function rayPlane(ray: { origin: V3; dir: V3 }, pl: Plane): V3 | null {
  const [ox, oy, oz] = ray.origin, [dx, dy, dz] = ray.dir;
  // f(t) = oz + dz·t − planeZ(o + d·t) = 0, linear in t
  const f0 = oz - planeZ(pl, ox, oy);
  const slope = dz - pl.a * dx - pl.b * dy;
  if (Math.abs(slope) < 1e-12) return null;
  const t = -f0 / slope;
  if (t <= 0) return null;
  return [ox + dx * t, oy + dy * t, oz + dz * t];
}

/** F8: the point along or across the previous segment (prev → last), whichever is nearer the cursor; Z from it. */
export function orthoPoint(prev: V3, last: V3, cursor: V3): V3 {
  const dx = last[0] - prev[0], dy = last[1] - prev[1];
  const len = Math.hypot(dx, dy);
  if (!len) return cursor;
  const ux = dx / len, uy = dy / len;
  const cx = cursor[0] - last[0], cy = cursor[1] - last[1];
  const along = cx * ux + cy * uy;
  const across = -cx * uy + cy * ux;
  return Math.abs(along) >= Math.abs(across)
    ? [last[0] + along * ux, last[1] + along * uy, cursor[2]]
    : [last[0] - across * uy, last[1] + across * ux, cursor[2]];
}

/** A typed length: a positive number, decimal comma or point. */
export function parseLength(text: string): number | null {
  const s = text.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(s)) return null;
  const v = Number(s);
  return v > 0 ? v : null;
}

/** The point at plan distance `length` from `last` toward `cursor`, on the slope of the rubber band. */
export function lengthPoint(last: V3, cursor: V3, length: number): V3 | null {
  const d = Math.hypot(cursor[0] - last[0], cursor[1] - last[1]);
  if (d < 1e-9) return null;
  const k = length / d;
  return [last[0] + (cursor[0] - last[0]) * k, last[1] + (cursor[1] - last[1]) * k, last[2] + (cursor[2] - last[2]) * k];
}
