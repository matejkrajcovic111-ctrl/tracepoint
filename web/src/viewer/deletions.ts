// Pending deletions (masters' cleaning, not yet applied to the scan files): which points they hide, and their encoding
// for the point shader (shaderfix.ts addDeletionFilter). The rule is the server's (server/lib/deletions.js): a point
// stays iff it is outside every 'remove' shape and inside every 'keep' shape of the deletions naming its scan; a
// polygon only reaches points in front of the camera it was drawn from. No imports: tested with node --test.

export type V3 = [number, number, number];
export interface DeletionBox { center: V3; size: V3; yaw: number }
export interface DeletionPolygon { m: number[]; poly: [number, number][] }
export interface Deletion {
  id: number;
  mode: 'remove' | 'keep';
  shape: { box: DeletionBox } | { polygons: DeletionPolygon[] };
}

/** Texels per row of the shader's data texture (5 header texels + up to 200 corners fit). */
export const DELETION_TEXELS = 256;

function inPolygon(x: number, y: number, poly: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Is an origin-relative point inside the deletion's shape? */
function insideShape(d: Deletion, rel: V3, origin: V3): boolean {
  const [rx, ry, rz] = rel;
  if ('box' in d.shape) {
    const { center, size, yaw } = d.shape.box;
    const dx = rx - (center[0] - origin[0]), dy = ry - (center[1] - origin[1]), dz = rz - (center[2] - origin[2]);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    return Math.abs(c * dx + s * dy) <= size[0] / 2 && Math.abs(-s * dx + c * dy) <= size[1] / 2 && Math.abs(dz) <= size[2] / 2;
  }
  for (const { m, poly } of d.shape.polygons) {
    const w = m[3] * rx + m[7] * ry + m[11] * rz + m[15];
    if (!(w > 1e-12)) continue;
    if (inPolygon((m[0] * rx + m[4] * ry + m[8] * rz + m[12]) / w, (m[1] * rx + m[5] * ry + m[9] * rz + m[13]) / w, poly)) return true;
  }
  return false;
}

/** keeps(x, y, z) for real coordinates: does the point survive all these deletions? */
export function deletionKeeps(list: readonly Deletion[], origin: V3): (x: number, y: number, z: number) => boolean {
  return (x, y, z) => {
    const rel: V3 = [x - origin[0], y - origin[1], z - origin[2]];
    for (const d of list) if (insideShape(d, rel, origin) !== (d.mode === 'keep')) return false;
    return true;
  };
}

/** A top-down "camera" (column-major): an origin-relative point maps to its own (x, y), w = 1, at any height. */
const PLAN_M = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1];

/**
 * A work area as a permanent 'keep' deletion: everything outside the plan polygon (real coordinates) is hidden,
 * through the full height. It goes through the same shader, keep test and picking as the pending deletions.
 */
export function planKeep(polygon: readonly (readonly [number, number])[], origin: V3): Deletion {
  const poly = polygon.map(([x, y]) => [x - origin[0], y - origin[1]] as [number, number]);
  return { id: -1, mode: 'keep', shape: { polygons: [{ m: PLAN_M, poly }] } };
}

/**
 * One texture row per shape (RGBA float):
 * texel 0: (kind 1 box | 2 polygon, deletion index, corners, mode 0 remove | 1 keep);
 * box: texel 1 (centre relative to the origin, yaw), texel 2 (size, 0);
 * polygon: texel 1 (NDC bounding box min x, min y, max x, max y), texels 2–5 the matrix columns, 6+ one corner each.
 * Rows of one deletion are adjacent (the shader resolves a deletion when its index changes).
 */
export function encodeDeletions(list: readonly Deletion[], origin: V3): { data: Float32Array; width: number; rows: number } {
  const rows: number[][] = [];
  list.forEach((d, index) => {
    const mode = d.mode === 'keep' ? 1 : 0;
    if ('box' in d.shape) {
      const { center, size, yaw } = d.shape.box;
      rows.push([1, index, 0, mode, center[0] - origin[0], center[1] - origin[1], center[2] - origin[2], yaw, size[0], size[1], size[2], 0]);
      return;
    }
    for (const { m, poly } of d.shape.polygons) {
      const xs = poly.map((c) => c[0]), ys = poly.map((c) => c[1]);
      const row = [2, index, poly.length, mode, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), ...m.slice(0, 16)];
      for (const [x, y] of poly.slice(0, DELETION_TEXELS - 6)) row.push(x, y, 0, 0);
      rows.push(row);
    }
  });
  const data = new Float32Array(Math.max(1, rows.length) * DELETION_TEXELS * 4);
  rows.forEach((r, i) => data.set(r, i * DELETION_TEXELS * 4));
  return { data, width: DELETION_TEXELS, rows: rows.length };
}
