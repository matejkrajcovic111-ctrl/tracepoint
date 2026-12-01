// Denser display (Display → Quality → "Denser display"): filler points between neighbouring cloud points, for the eye
// only. They live in their own child object under the octree node, so picking and snapping (which read the node's
// own geometry, see pick.ts and PointView.pickAt) never see them, and nothing is stored or exported.
//
// One round of midpoints: every point is joined to up to K nearest neighbours closer than SPREAD × the typical point
// spacing, and each such pair gets a point halfway, coloured like the first point of the pair (blending two colours
// smeared edges and texture). Two to three filler points per real one, only across small gaps. Only the scanner's
// full-resolution data (the octree's leaf nodes) gets filler, so it is even wherever you are close up (a
// first version, on every detail level with 6 neighbours, looked uneven and blurry).
// Pure functions here (unit-tested); the worker and the 3D view use them.

export const K = 3;
export const SPREAD = 1.6;

type Num = ArrayLike<number>;
export type Typed = Float32Array | Float64Array | Uint8Array | Uint16Array | Uint32Array | Int8Array | Int16Array | Int32Array;

/** The median distance from a point to its nearest neighbour, over up to `sample` points (exact search). */
export function medianSpacing(pos: Num, sample = 400): number {
  const n = Math.floor(pos.length / 3);
  if (n < 2) return 0;
  const step = Math.max(1, Math.floor(n / sample));
  const d: number[] = [];
  for (let i = 0; i < n; i += step) {
    let best = Infinity;
    const x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2];
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const dx = pos[3 * j] - x, dy = pos[3 * j + 1] - y, dz = pos[3 * j + 2] - z;
      const q = dx * dx + dy * dy + dz * dz;
      if (q > 0 && q < best) best = q;
    }
    if (best < Infinity) d.push(Math.sqrt(best));
  }
  d.sort((a, b) => a - b);
  return d.length ? d[Math.floor(d.length / 2)] : 0;
}

/** Pairs (i, j), i < j, each point with up to k nearest neighbours within maxDist: [i0, j0, i1, j1, …]. */
export function neighbourPairs(pos: Num, maxDist: number, k = K): Uint32Array {
  const n = Math.floor(pos.length / 3);
  if (n < 2 || !(maxDist > 0)) return new Uint32Array(0);
  const cell = maxDist, max2 = maxDist * maxDist;
  const key = (ix: number, iy: number, iz: number) => (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) | 0;
  const grid = new Map<number, number[]>();
  const cellOf = new Int32Array(3 * n);
  for (let i = 0; i < n; i++) {
    const ix = Math.floor(pos[3 * i] / cell), iy = Math.floor(pos[3 * i + 1] / cell), iz = Math.floor(pos[3 * i + 2] / cell);
    cellOf[3 * i] = ix; cellOf[3 * i + 1] = iy; cellOf[3 * i + 2] = iz;
    const kk = key(ix, iy, iz);
    const list = grid.get(kk);
    if (list) list.push(i); else grid.set(kk, [i]);
  }
  const out: number[] = [];
  const bestJ = new Int32Array(k), bestD = new Float64Array(k);
  for (let i = 0; i < n; i++) {
    let found = 0;
    const x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const list = grid.get(key(cellOf[3 * i] + dx, cellOf[3 * i + 1] + dy, cellOf[3 * i + 2] + dz));
      if (!list) continue;
      for (const j of list) {
        if (j <= i) continue;
        const ex = pos[3 * j] - x, ey = pos[3 * j + 1] - y, ez = pos[3 * j + 2] - z;
        const q = ex * ex + ey * ey + ez * ez;
        if (q > max2 || q === 0) continue;
        // keep the k nearest (insertion into a small sorted list)
        if (found < k) { bestJ[found] = j; bestD[found] = q; found++; } else if (q < bestD[k - 1]) { bestJ[k - 1] = j; bestD[k - 1] = q; } else continue;
        for (let a = Math.min(found, k) - 1; a > 0 && bestD[a] < bestD[a - 1]; a--) {
          [bestD[a], bestD[a - 1]] = [bestD[a - 1], bestD[a]];
          [bestJ[a], bestJ[a - 1]] = [bestJ[a - 1], bestJ[a]];
        }
      }
    }
    // Hash collisions can list a far cell's points: the distance test above already dropped them.
    const seen = new Set<number>();
    for (let a = 0; a < found; a++) if (!seen.has(bestJ[a])) { seen.add(bestJ[a]); out.push(i, bestJ[a]); }
  }
  return Uint32Array.from(out);
}

/** The filler points' values of one attribute: halfway ('mid', e.g. position, colour) or the first point's ('first'). */
export function fillerAttribute<T extends Typed>(src: T, itemSize: number, pairs: Uint32Array, kind: 'mid' | 'first'): T {
  const m = pairs.length / 2;
  const out = new (src.constructor as new (n: number) => T)(m * itemSize);
  const integer = !(src instanceof Float32Array || src instanceof Float64Array);
  for (let p = 0; p < m; p++) {
    const i = pairs[2 * p] * itemSize, j = pairs[2 * p + 1] * itemSize, o = p * itemSize;
    for (let c = 0; c < itemSize; c++) {
      if (kind === 'first') out[o + c] = src[i + c];
      else { const v = (src[i + c] + src[j + c]) / 2; out[o + c] = integer ? Math.round(v) : v; }
    }
  }
  return out;
}

/** How an attribute of a node's geometry is filled in: halfway for the position, everything else copied. */
export const fillKind = (name: string): 'mid' | 'first' => (name === 'position' ? 'mid' : 'first');
