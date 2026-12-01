// Polygon cleaning in the browser: a polygon drawn on the screen with the camera it was drawn from (the same rule as
// the server's polygonsContain), and which scans a selection can reach. No imports: tested with node --test.

export type V3 = [number, number, number];
/** m: column-major view-projection for coordinates relative to the project origin; poly: NDC corners. */
export interface ScreenPolygon { m: number[]; poly: [number, number][] }

/** Even-odd point in polygon. */
export function pointInPolygon(x: number, y: number, poly: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The 8 corners of an axis-aligned extent. */
export function boxCorners(min: V3, max: V3): V3[] {
  const out: V3[] = [];
  for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) out.push([x, y, z]);
  return out;
}

const clip = (m: number[], p: V3) => ({
  x: m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
  y: m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
  w: m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15],
});

/**
 * Can a scan (its extent's corners, relative to the origin) have points inside one of the polygons? Generous: the
 * projected corners' screen rectangle overlaps the polygon's; an extent partly behind the camera counts as reached,
 * one wholly behind it does not.
 */
export function reachesPolygons(corners: V3[], polys: readonly ScreenPolygon[]): boolean {
  for (const { m, poly } of polys) {
    const c = corners.map((p) => clip(m, p));
    const front = c.filter((q) => q.w > 1e-9);
    if (!front.length) continue;
    if (front.length < c.length) return true;
    const xs = front.map((q) => q.x / q.w), ys = front.map((q) => q.y / q.w);
    const px = poly.map((q) => q[0]), py = poly.map((q) => q[1]);
    if (Math.max(...xs) >= Math.min(...px) && Math.min(...xs) <= Math.max(...px)
      && Math.max(...ys) >= Math.min(...py) && Math.min(...ys) <= Math.max(...py)) return true;
  }
  return false;
}
