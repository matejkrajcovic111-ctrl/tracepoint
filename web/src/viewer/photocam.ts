// Scan photos as views all round the places the scanner took them. A photo has a pose (world → camera rotation q,
// centre p in project coordinates; the camera looks along +z, image x right, image y down) and a camera model:
// pinhole (Lixel Studio's perspective views) or the K1's fisheyes (Kannala-Brandt kb4). Standing at a spot, every
// direction is looked up in the photos of that moment (projectToPhoto; the photo sphere's shader does the same).
type V3 = [number, number, number];

export interface PhotoCamera { model?: 'pinhole' | 'kb4'; w: number; h: number; fx: number; fy: number; cx: number; cy: number; k?: number[] }
export interface Photo { name: string; cam: string; p: V3; q: [number, number, number, number] }
export interface ScanPhotos { scanId: number; cameras: Record<string, PhotoCamera>; photos: Photo[] }

/** A view ray from the spot is taken to end this far away when it does not meet the ground sooner (sky, level). */
export const FAR_SURFACE = 60;

/**
 * The direction the photo taken from `offset` (its camera centre minus the spot, metres) saw the thing the view ray
 * `dir` from the spot meets: the ground `groundH` below the spot, or FAR_SURFACE away. The K1's two fisheyes sit
 * 7.6 cm apart; drawn from the spot between them, the ground under the operator was off by a few centimetres.
 */
export function photoRay(dir: V3, offset: V3, groundH: number): V3 {
  const n = Math.hypot(dir[0], dir[1], dir[2]);
  const d = [dir[0] / n, dir[1] / n, dir[2] / n];
  const t = d[2] < 0 ? Math.min(FAR_SURFACE, groundH / -d[2]) : FAR_SURFACE;
  const r = [d[0] * t - offset[0], d[1] * t - offset[1], d[2] * t - offset[2]];
  const m = Math.hypot(r[0], r[1], r[2]);
  return [r[0] / m, r[1] / m, r[2] / m];
}

/**
 * How high a photo spot is above the ground, from points around it (d: horizontal distance from the spot, dz: height
 * relative to it, metres): the median drop to the points within 1 m (2.5 m when fewer than 15 are that close),
 * leaving out anything less than 0.3 m below the cameras (the operator, railings, branches). Null without enough.
 * On the K1's real scans this is within 1-2 cm of the ground right under the spot, even from 60 points.
 */
export function groundHeightFrom(samples: { d: number; dz: number }[]): number | null {
  const below = samples.filter((s) => s.dz < -0.3 && s.dz > -5);
  for (const r of [1, 2.5]) {
    const z = below.filter((s) => s.d < r).map((s) => s.dz).sort((a, b) => a - b);
    if (z.length >= 15) return -z[Math.floor(z.length / 2)];
  }
  return null;
}

/**
 * The points within r (horizontally) of a spot, as groundHeightFrom takes them: each one's horizontal distance and
 * height relative to the spot. Pieces keep their points relative to their own corner (offset, in the scene's
 * coordinates, like the spot). Plain arithmetic in each piece's own coordinates: moving every point into the scene
 * with a matrix took seconds at a dense spot on an office PC, twice per spot.
 */
export function groundSamplesNear(pieces: { offset: ArrayLike<number>; positions: ArrayLike<number> }[], spot: ArrayLike<number>, r: number) {
  const out: { d: number; dz: number }[] = [];
  const r2 = r * r;
  for (const { offset, positions: a } of pieces) {
    const x = spot[0] - offset[0], y = spot[1] - offset[1], z = spot[2] - offset[2];
    for (let i = 0; i < a.length; i += 3) {
      const dx = a[i] - x, dy = a[i + 1] - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < r2) out.push({ d: Math.sqrt(d2), dz: a[i + 2] - z });
    }
  }
  return out;
}

/** Fisheyes see a little past 90° to the side; beyond this the lens shows its own housing. */
export const FISHEYE_MAX_THETA = (100 * Math.PI) / 180;
/** The photos fade out over this share of their width at their edges, so neighbouring photos blend. */
export const EDGE_FADE = 0.04;

/** The rotation matrix (rows) of a unit quaternion (w, x, y, z). */
export function rotation(q: Photo['q']): [V3, V3, V3] {
  const [w, x, y, z] = q;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const fade = (d: number) => Math.max(0, Math.min(1, d / EDGE_FADE));

/**
 * Where a world direction lands in a photo: u, v as shares of its width and height (v down), and how much the photo
 * counts there (1 inside, falling to 0 at its edge). null: the photo does not see that way.
 */
export function projectToPhoto(cam: PhotoCamera, q: Photo['q'], dir: V3): { u: number; v: number; weight: number } | null {
  const R = rotation(q);
  const x = dot(R[0], dir), y = dot(R[1], dir), z = dot(R[2], dir);
  let px: number, py: number, w = 1;
  if (cam.model === 'kb4') {
    const r = Math.hypot(x, y);
    const th = Math.atan2(r, z);
    if (th > FISHEYE_MAX_THETA) return null;
    const [k1, k2, k3, k4] = cam.k ?? [0, 0, 0, 0];
    const t2 = th * th;
    const thd = th * (1 + t2 * (k1 + t2 * (k2 + t2 * (k3 + t2 * k4))));
    const s = r > 1e-12 ? thd / r : 0;
    px = cam.fx * s * x + cam.cx;
    py = cam.fy * s * y + cam.cy;
    w = Math.max(0, Math.min(1, (FISHEYE_MAX_THETA - th) / 0.1));
  } else {
    if (z <= 1e-9) return null;
    px = (cam.fx * x) / z + cam.cx;
    py = (cam.fy * y) / z + cam.cy;
  }
  const u = px / cam.w, v = py / cam.h;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;
  return { u, v, weight: w * fade(Math.min(u, 1 - u)) * fade(Math.min(v, 1 - v)) };
}

/** The closest place a photo was taken (the scanner's path: a street), within maxDist on the map, or null. */
export function nearestCapture(target: V3, scans: ScanPhotos[], maxDist: number): V3 | null {
  let best: V3 | null = null, bestD = maxDist;
  for (const s of scans) {
    for (const p of s.photos) {
      const d = Math.hypot(p.p[0] - target[0], p.p[1] - target[1]);
      if (d <= bestD) { bestD = d; best = p.p; }
    }
  }
  return best ? [...best] as V3 : null;
}

/** One moment the scanner took photos (the K1: two fisheyes, or six perspective views), at the mean of their centres. */
export interface Station { scanId: number; key: string; p: V3; photos: Photo[] }

/** The capture moment of a photo: camera_k/<time>.jpg (fisheye) or camera_k/<time>_<n>.jpg (perspective) → <time>. */
const momentOf = (name: string) => (name.split('/').pop() ?? name).replace(/\.jpg$/i, '').replace(/_\d+$/, '');

/** Numeric text order (9.5 before 10.5). One collator: localeCompare with options builds one per call, which took
 *  50 ms for a 16 000-photo project when it opened. */
const byTime = new Intl.Collator('en', { numeric: true }).compare;

/** Every scan's capture moments, each scan in time order. */
export function stationsOf(scans: ScanPhotos[]): Station[] {
  const out: Station[] = [];
  for (const s of scans) {
    const by = new Map<string, Photo[]>();
    for (const p of s.photos) {
      const k = momentOf(p.name);
      const list = by.get(k);
      if (list) list.push(p); else by.set(k, [p]);
    }
    const keys = [...by.keys()].sort(byTime);
    for (const key of keys) {
      const photos = by.get(key)!;
      const p = [0, 1, 2].map((i) => photos.reduce((a, x) => a + x.p[i], 0) / photos.length) as V3;
      out.push({ scanId: s.scanId, key, p, photos });
    }
  }
  return out;
}

/** A spot about every `spacing` metres along each scan (the balls in the view). */
export function thinStations(list: Station[], spacing: number): Station[] {
  const out: Station[] = [];
  let last: Station | null = null;
  for (const s of list) {
    if (!last || last.scanId !== s.scanId || Math.hypot(s.p[0] - last.p[0], s.p[1] - last.p[1], s.p[2] - last.p[2]) >= spacing) {
      out.push(s);
      last = s;
    }
  }
  return out;
}

/** Balls closer than this (metres along the view) cannot be picked. */
const MIN_PICK_DEPTH = 1;

/** The spot nearest a point (in 3D), within maxDist, or null. */
export function nearestStation(target: V3, list: Station[], maxDist: number): Station | null {
  let best: Station | null = null, bestD = maxDist;
  for (const s of list) {
    const d = Math.hypot(s.p[0] - target[0], s.p[1] - target[1], s.p[2] - target[2]);
    if (d <= bestD) { bestD = d; best = s; }
  }
  return best;
}

/**
 * The ball under the mouse: balls as drawn (screen x, y in pixels, depth along the view, drawn radius r in pixels);
 * the mouse may miss a small one by `slack` pixels. The nearest of those that hold it, or null.
 */
export function pickOnScreen(balls: { x: number; y: number; depth: number; r: number }[], mx: number, my: number, slack: number): number | null {
  let best: number | null = null, bestDepth = Infinity;
  balls.forEach((b, i) => {
    // The ball you stand at (and one right beside you) would fill the view and hide the others.
    if (b.depth < MIN_PICK_DEPTH || b.depth >= bestDepth) return;
    if (Math.hypot(b.x - mx, b.y - my) <= b.r + slack) { best = i; bestDepth = b.depth; }
  });
  return best;
}

/** The previous (-1) or next (+1) spot of the same scan in the list. */
export function stepStation(list: Station[], cur: Station, step: 1 | -1): Station | null {
  const i = list.findIndex((s) => s.scanId === cur.scanId && s.key === cur.key);
  const n = i >= 0 ? list[i + step] : undefined;
  return n && n.scanId === cur.scanId ? n : null;
}
