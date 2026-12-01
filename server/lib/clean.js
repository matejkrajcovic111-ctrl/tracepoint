// Cleaning a scan with a box or with polygons drawn on the screen (masters): keep only the points inside, or remove
// the points inside.
// The scan's octree is read back into a LAS file (lossless), which PotreeConverter then turns into the new octree.
import { LasWriter } from './las.js';
import { forEachNode, pointLayout, readMetadata } from './octree.js';

/**
 * A box in real coordinates: centre, size (x, y, z in metres) and yaw (radians about Z).
 * Throws a readable error for anything else; returns a clean copy.
 */
export function validateBox(box) {
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  const vec = (v) => Array.isArray(v) && v.length === 3 && v.every(num);
  if (!box || !vec(box.center) || !vec(box.size) || !num(box.yaw ?? 0)) {
    throw new Error('box must have center [x, y, z], size [x, y, z] and yaw');
  }
  if (box.size.some((s) => s <= 0 || s > 1e6)) throw new Error('box size must be between 0 and 1000 km');
  return { center: [...box.center], size: [...box.size], yaw: box.yaw ?? 0 };
}

/** inside(x, y, z) for real coordinates. Same rule as the browser's clip box. */
export function boxContains(box) {
  const [cx, cy, cz] = box.center, [hx, hy, hz] = box.size.map((s) => s / 2);
  const c = Math.cos(box.yaw), s = Math.sin(box.yaw);
  return (x, y, z) => {
    const dx = x - cx, dy = y - cy;
    const lx = c * dx + s * dy, ly = -s * dx + c * dy;
    return Math.abs(lx) <= hx && Math.abs(ly) <= hy && Math.abs(z - cz) <= hz;
  };
}

/**
 * Polygons drawn on the screen, each with the camera it was drawn from: { m: 16 numbers (column-major
 * view-projection matrix for coordinates relative to the project origin), poly: [[x, y], …] in NDC (-1 … 1) }.
 * 1–20 polygons, 3–200 corners. Throws a readable error; returns a clean copy.
 */
export function validatePolygons(list) {
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  if (!Array.isArray(list) || list.length < 1 || list.length > 20) throw new Error('Draw 1 to 20 polygons.');
  return list.map((g, i) => {
    if (!g || !Array.isArray(g.m) || g.m.length !== 16 || !g.m.every(num)) throw new Error(`Polygon ${i + 1}: the camera must be 16 numbers.`);
    if (!Array.isArray(g.poly) || g.poly.length < 3 || g.poly.length > 200) throw new Error(`Polygon ${i + 1} needs 3 to 200 corners.`);
    const poly = g.poly.map((c, k) => {
      if (!Array.isArray(c) || c.length !== 2 || !c.every(num)) throw new Error(`Polygon ${i + 1}, corner ${k + 1} must be [x, y].`);
      return [c[0], c[1]];
    });
    return { m: [...g.m], poly };
  });
}

/** Even-odd point in polygon. */
export function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * inside(x, y, z) for real coordinates: in front of a polygon's camera (w > 0) and projected inside the polygon,
 * for any of the polygons. Whole depth: however far the point is. Float64 throughout (origin subtracted first).
 */
export function polygonsContain(list, origin) {
  const [ox, oy, oz] = origin ?? [0, 0, 0];
  return (x, y, z) => {
    const rx = x - ox, ry = y - oy, rz = z - oz;
    for (const { m, poly } of list) {
      const w = m[3] * rx + m[7] * ry + m[11] * rz + m[15];
      if (!(w > 1e-12)) continue;
      const cx = (m[0] * rx + m[4] * ry + m[8] * rz + m[12]) / w;
      const cy = (m[1] * rx + m[5] * ry + m[9] * rz + m[13]) / w;
      if (pointInPolygon(cx, cy, poly)) return true;
    }
    return false;
  };
}

/** Does the box touch an axis-aligned extent (min/max)? Used to pick the scans a cleaning affects. */
export function boxTouchesExtent(box, min, max) {
  const r = Math.hypot(box.size[0], box.size[1]) / 2;
  return box.center[0] + r >= min[0] && box.center[0] - r <= max[0] &&
    box.center[1] + r >= min[1] && box.center[1] - r <= max[1] &&
    box.center[2] + box.size[2] / 2 >= min[2] && box.center[2] - box.size[2] / 2 <= max[2];
}

/**
 * Write the points that survive the cleaning to a LAS file.
 * mode 'keep': points inside the box survive; 'remove': points outside survive. Returns { kept, total, corrupt }.
 */
export async function cleanOctreeToLas({ dir, out, box, polygons = null, origin = null, mode, onProgress = () => {} }) {
  const inside = polygons ? polygonsContain(polygons, origin) : boxContains(box);
  const keepInside = mode === 'keep';
  return filterOctreeToLas({ dir, out, keep: (x, y, z) => inside(x, y, z) === keepInside, onProgress });
}

/**
 * Write the points of an octree for which keep(x, y, z) holds to a LAS file, unchanged (lossless).
 * Points outside the scan's own extent (metadata position min/max) are always dropped: PotreeConverter 2.1 now and
 * then writes a few garbage records (seen: 426 of 149 M, hundreds of km away), which would blow up the rebuilt
 * scan's bounds. Returns { kept, total, corrupt }.
 */
export async function filterOctreeToLas({ dir, out, keep, touches = null, onProgress = () => {} }) {
  const meta = await readMetadata(dir);
  const { attributes, bytesPerPoint } = pointLayout(meta);
  const pos = attributes.position.offset;
  const [sx, sy, sz] = meta.scale, [ox, oy, oz] = meta.offset;
  const range = meta.attributes.find((a) => a.name === 'position');
  const tol = Math.max(...meta.scale);
  const lo = (range?.min ?? [-Infinity, -Infinity, -Infinity]).map((v) => v - tol);
  const hi = (range?.max ?? [Infinity, Infinity, Infinity]).map((v) => v + tol);
  const writer = await LasWriter.create(out, meta);
  let total = 0, corrupt = 0;
  try {
    await forEachNode(dir, meta, async (buf, n) => {
      total += n;
      await writer.write(buf, n, (i) => {
        const p = i * bytesPerPoint + pos;
        const x = buf.readInt32LE(p) * sx + ox, y = buf.readInt32LE(p + 4) * sy + oy, z = buf.readInt32LE(p + 8) * sz + oz;
        if (!(x >= lo[0] && x <= hi[0] && y >= lo[1] && y <= hi[1] && z >= lo[2] && z <= hi[2])) { corrupt++; return false; }
        return keep(x, y, z);
      });
    }, onProgress, touches);
  } finally {
    await writer.close();
  }
  return { kept: writer.count, total, corrupt };
}
