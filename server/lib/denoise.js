// Noise cleaning of a scan: points with too few neighbours are dropped (dust and insects in the air, passers-by and
// cars caught for a moment, reflections behind glass). Two passes over the octree: count the points in a 3D grid,
// then write every point whose cell and 26 neighbouring cells hold enough points to a LAS file (lossless), which
// PotreeConverter turns into the new octree, as for the box cleaning.
//
// The grid is a fixed hash table of 8-bit counts, so memory stays at 64 MB for any scan size. Two cells that share a
// slot add up: a count is never lower than the truth, so a crowded table only keeps more points, it never drops a
// surface.
import { filterOctreeToLas } from './clean.js';
import { forEachNode, pointLayout, readMetadata } from './octree.js';

/** cell: grid size in metres (the neighbourhood is 3 cells wide); min: points needed there, the point included. */
// Raised once: the first, very gentle levels removed too little (even the strongest took only 0.003 %). Measured on a real 88 M point SLAM scan already cleaned with the old strongest level: mild removes a further
// 0.012 %, medium 0.08 %, strong 0.48 %. Thin real things (wires, thin poles, far ground) are sparse too: check them.
export const NOISE_LEVELS = Object.freeze({
  mild: Object.freeze({ cell: 0.2, min: 6 }),
  medium: Object.freeze({ cell: 0.15, min: 10 }),
  strong: Object.freeze({ cell: 0.1, min: 20 }),
});

const BITS = 26;
const MASK = (1 << BITS) - 1;

export class VoxelCounts {
  /** cell in metres; origin: any point near the data (keeps the cell numbers small). */
  /** buffer: a SharedArrayBuffer of 2^bits bytes, when several threads count into one grid (see addShared). */
  constructor(cell, origin, bits = BITS, buffer = null) {
    this.cell = cell; this.origin = origin;
    this.mask = bits === BITS ? MASK : (1 << bits) - 1;
    this.counts = buffer ? new Uint8Array(buffer) : new Uint8Array(this.mask + 1);
  }

  /** add() for a grid in shared memory that other threads count into at the same time: no count is lost. */
  addShared(x, y, z) {
    const [ix, iy, iz] = this.index(x, y, z);
    const s = this.slot(ix, iy, iz), c = this.counts;
    for (let v = Atomics.load(c, s); v < 255;) {
      const was = Atomics.compareExchange(c, s, v, v + 1);
      if (was === v) return;
      v = was;
    }
  }

  slot(ix, iy, iz) {
    return (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) & this.mask;
  }

  index(x, y, z) {
    const c = this.cell, o = this.origin;
    return [Math.floor((x - o[0]) / c), Math.floor((y - o[1]) / c), Math.floor((z - o[2]) / c)];
  }

  add(x, y, z) {
    const [ix, iy, iz] = this.index(x, y, z);
    const s = this.slot(ix, iy, iz);
    if (this.counts[s] < 255) this.counts[s]++;
  }

  /** Points in the cell of (x, y, z) and its 26 neighbours; stops early once `enough` is reached. */
  around(x, y, z, enough) {
    const [ix, iy, iz] = this.index(x, y, z);
    let n = this.counts[this.slot(ix, iy, iz)];
    if (n >= enough) return n;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      if (!dx && !dy && !dz) continue;
      n += this.counts[this.slot(ix + dx, iy + dy, iz + dz)];
      if (n >= enough) return n;
    }
    return n;
  }
}

/** Write the scan's points without the noise to a LAS file. Returns { kept, total, corrupt } like the box cleaning. */
export async function denoiseOctreeToLas({ dir, out, level, onProgress = () => {} }) {
  const p = NOISE_LEVELS[level];
  if (!p) throw new Error(`Unknown noise cleaning strength: ${level}`);
  const meta = await readMetadata(dir);
  const { attributes, bytesPerPoint } = pointLayout(meta);
  const pos = attributes.position.offset;
  const [sx, sy, sz] = meta.scale, [ox, oy, oz] = meta.offset;
  const grid = new VoxelCounts(p.cell, meta.offset);
  // Pass 1: count.
  await forEachNode(dir, meta, (buf, n) => {
    for (let i = 0, o = pos; i < n; i++, o += bytesPerPoint) {
      grid.add(buf.readInt32LE(o) * sx + ox, buf.readInt32LE(o + 4) * sy + oy, buf.readInt32LE(o + 8) * sz + oz);
    }
  }, (f) => onProgress(f / 2));
  // Pass 2: keep the points with enough neighbours.
  return filterOctreeToLas({ dir, out, keep: (x, y, z) => grid.around(x, y, z, p.min) >= p.min, onProgress: (f) => onProgress(0.5 + f / 2) });
}
