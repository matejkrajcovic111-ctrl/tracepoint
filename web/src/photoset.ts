// The photos of scans in Lixel Studio's result folders (chosen with a folder picker: one scan's folder, or a whole job
// with many). Each scan's result folder <name>/ holds the K1's two fisheyes, images/camera_k/<time>.jpg, with their
// poses in img_traj.csv (all round: preferred), and the six perspective views cut from them, perspective/images/...
// with perspective/cameras.txt, images.txt and map_config.json beside perspective/.
interface Picked { name: string; webkitRelativePath: string; size: number }

export interface PhotoSet<F extends Picked = File> {
  /** The result folder's name (Lixel names it like the scan: <name>_YYYY-MM-DD-hhmmss). */
  name: string;
  kind: 'fisheye' | 'perspective';
  index: { traj?: F; cameras?: F; images?: F; mapConfig?: F };
  /** Upload name (camera_k__file.jpg) → file. */
  photos: Map<string, F>;
  bytes: number;
}

const PHOTO = /^camera_\d{1,2}\/[A-Za-z0-9._-]{1,120}\.jpg$/;
const path = (x: Picked) => x.webkitRelativePath || x.name;

function photosUnder<F extends Picked>(files: F[], dir: string) {
  const photos = new Map<string, F>();
  let bytes = 0;
  for (const x of files) {
    const p = path(x);
    if (!p.startsWith(dir)) continue;
    const rel = p.slice(dir.length);
    if (!PHOTO.test(rel)) continue;
    photos.set(rel.replace('/', '__'), x);
    bytes += x.size;
  }
  return { photos, bytes };
}

/** Every scan's photos among the files picked, in name order. */
export function findPhotoSets<F extends Picked>(files: F[]): PhotoSet<F>[] {
  const byPath = new Map(files.map((x) => [path(x), x]));
  const bases = new Set<string>();
  for (const x of files) {
    const m = /^(.*\/)?(img_traj\.csv|perspective\/cameras\.txt)$/.exec(path(x));
    if (m) bases.add(m[1] ?? '');
  }
  const out: PhotoSet<F>[] = [];
  for (const base of bases) {
    const name = base.replace(/\/$/, '').split('/').pop() || 'photos';
    const traj = byPath.get(`${base}img_traj.csv`);
    if (traj) {
      const { photos, bytes } = photosUnder(files, `${base}images/`);
      if (photos.size) { out.push({ name, kind: 'fisheye', index: { traj }, photos, bytes }); continue; }
    }
    const cameras = byPath.get(`${base}perspective/cameras.txt`), images = byPath.get(`${base}perspective/images.txt`);
    const mapConfig = byPath.get(`${base}map_config.json`);
    if (cameras && images && mapConfig) {
      const { photos, bytes } = photosUnder(files, `${base}perspective/images/`);
      if (photos.size) out.push({ name, kind: 'perspective', index: { cameras, images, mapConfig }, photos, bytes });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
}

const bare = (s: string) => s.trim().replace(/\.(las|laz|e57)$/i, '').toLowerCase();

/**
 * Which scan each photo set belongs to: the scan of the same name (Lixel names the scan file like its result folder),
 * or null. single: the photos were picked for one scan, so when exactly one set was found it is that scan's.
 */
export function matchSets<F extends Picked>(sets: PhotoSet<F>[], scans: { id: number; name: string }[], { single = false } = {}): { set: PhotoSet<F>; scanId: number | null }[] {
  if (single && sets.length === 1 && scans.length === 1) return [{ set: sets[0], scanId: scans[0].id }];
  return sets.map((set) => ({ set, scanId: scans.find((s) => bare(s.name) === bare(set.name))?.id ?? null }));
}

/** images.txt without its 2D observation lines (most of the file): the server needs only the poses. */
export function poseLinesOnly(text: string): string {
  return text.split(/\r?\n/).filter((l) => l.startsWith('#') || l.trim().split(/\s+/).length === 10).map((l) => `${l}\n`).join('');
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
