// A scan's photos, chosen from Lixel Studio's result folder of that scan: the K1's two fisheyes,
// images/camera_k/<time>.jpg, and where each was taken, img_traj.csv beside images/.
//
// The browser lists every file under the folder chosen before the page sees any of them, and a job folder holds
// tens of thousands (the perspective views cut from the fisheyes, three times as many); a browser can stall or crash
// on that. So the folder to choose is images/ itself, and img_traj.csv comes in a second step. A scan's whole result
// folder still works (img_traj.csv is then found in it); a folder with several scans does not: nothing in the
// paths would say which scan the photos are of.
import { isPositiveJtsk } from '../../shared/jtsk.js';

interface Picked { name: string; webkitRelativePath: string; size: number }

export interface PhotoSet<F extends Picked = File> {
  /** img_traj.csv: the photos' names and poses. */
  traj: F;
  /** Upload name (camera_k__file.jpg) → file. */
  photos: Map<string, F>;
  bytes: number;
}

/** A photo and the place it was taken (national grid), from img_traj.csv. */
export interface TrajPhoto { name: string; x: number; y: number }
export interface Extent { min: number[]; max: number[] }

const PHOTO = /^(?:(.*)\/)?(camera_\d{1,2})\/([A-Za-z0-9._-]{1,120}\.jpg)$/;
const path = (x: Picked) => x.webkitRelativePath || x.name;
const inPerspective = (p: string) => /(^|\/)perspective\//.test(p);

/**
 * The fisheye photos among the files of a chosen folder (perspective views left out), and img_traj.csv if the folder
 * had it. error: none (no photos) or several (photos of more than one scan).
 */
export function photosInFolder<F extends Picked>(files: F[]): { photos: Map<string, F>; bytes: number; traj: F | null } | { error: 'none' | 'several' } {
  const photos = new Map<string, F>();
  const dirs = new Set<string>();
  const trajs: F[] = [];
  let bytes = 0;
  for (const x of files) {
    const p = path(x);
    if (inPerspective(p)) continue;
    if (p.split('/').pop() === 'img_traj.csv') { trajs.push(x); continue; }
    const m = PHOTO.exec(p);
    if (!m) continue;
    dirs.add(m[1] ?? '');
    photos.set(`${m[2]}__${m[3]}`, x);
    bytes += x.size;
  }
  if (!photos.size) return { error: 'none' };
  if (dirs.size > 1 || trajs.length > 1) return { error: 'several' };
  return { photos, bytes, traj: trajs[0] ?? null };
}

/** The photos img_traj.csv lists (timestamp, camera_k/file.jpg, x y z, quaternion), named as they are uploaded. */
export function readTraj(text: string): TrajPhoto[] {
  const out = readTrajAsWritten(text);
  // Positive S-JTSK is turned negative, as the server keeps scans and photos (shared/jtsk.js).
  if (!out.length) return out;
  const xs = out.map((p) => p.x), ys = out.map((p) => p.y);
  if (!isPositiveJtsk([Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)])) return out;
  return out.map((p) => ({ ...p, x: -p.x, y: -p.y }));
}

function readTrajAsWritten(text: string): TrajPhoto[] {
  const out: TrajPhoto[] = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim().split(/\s+/);
    if (t.length !== 9 || !/^camera_\d{1,2}\/[A-Za-z0-9._-]{1,120}\.jpg$/.test(t[1])) continue;
    const x = Number(t[2]), y = Number(t[3]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    out.push({ name: t[1].replace('/', '__'), x, y });
  }
  return out;
}

/** How far around a scan's extent its photos may be taken (the scanner can stand at the edge of what it keeps). */
const MARGIN_M = 30;

/**
 * Whether the chosen photos fit: 'mismatch' when the folder lacks most of the photos img_traj.csv lists (another
 * scan's images folder), 'elsewhere' when most were taken away from the scan's extent (another scan's photos), else
 * null. Without a known extent only the first is checked.
 */
export function checkPhotos(traj: TrajPhoto[], photos: Map<string, unknown>, extent: Extent | null): 'mismatch' | 'elsewhere' | null {
  const found = traj.filter((p) => photos.has(p.name)).length;
  if (!traj.length || found < traj.length / 2) return 'mismatch';
  if (!extent) return null;
  const near = traj.filter((p) => p.x >= extent.min[0] - MARGIN_M && p.x <= extent.max[0] + MARGIN_M
    && p.y >= extent.min[1] - MARGIN_M && p.y <= extent.max[1] + MARGIN_M).length;
  return near < traj.length * 0.9 ? 'elsewhere' : null;
}

/** Bytes of a LAS/LAZ header needed for its extent. */
export const LAS_HEADER_BYTES = 227;

/** A LAS or LAZ file's extent from its header (null for another file). */
export function lasExtent(header: ArrayBuffer): Extent | null {
  if (header.byteLength < LAS_HEADER_BYTES) return null;
  const v = new DataView(header);
  if (String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3)) !== 'LASF') return null;
  const d = (o: number) => v.getFloat64(o, true);
  const e = { min: [d(187), d(203), d(219)], max: [d(179), d(195), d(211)] };
  // Positive S-JTSK: the extent the scan will have on the server, where it is turned negative (shared/jtsk.js).
  return isPositiveJtsk(e.min, e.max) ? { min: [-e.max[0], -e.max[1], e.min[2]], max: [-e.min[0], -e.min[1], e.max[2]] } : e;
}

/** Consecutive groups of at most maxCount items and about maxBytes (an item larger than that goes alone). */
export function batches<T extends { size: number }>(items: T[], maxCount: number, maxBytes: number): T[][] {
  const out: T[][] = [];
  let cur: T[] = [], bytes = 0;
  for (const it of items) {
    if (cur.length && (cur.length >= maxCount || bytes + it.size > maxBytes)) { out.push(cur); cur = []; bytes = 0; }
    cur.push(it);
    bytes += it.size;
  }
  if (cur.length) out.push(cur);
  return out;
}
