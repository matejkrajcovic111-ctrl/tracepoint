// Automatic ground classification: the lowest point in every grid cell, a progressive morphological filter (an
// opening with growing windows; a cell that sticks out of the opened surface by more than the slope allows is not
// ground: walls, cars, people, low vegetation), the ground surface filled in under what was not ground, and every
// point within a small height of that surface is ground. CPU only; two passes over the octree.
import { CLASS } from './classes.js';
import { LasWriter } from './las.js';
import { forEachNode, pointLayout, readMetadata } from './octree.js';

export const GROUND = Object.freeze({
  cell: 0.5, // m
  maxWindow: 16, // m: wider flat objects (big roofs) may count as ground; a handheld scan rarely sees roofs
  slope: 0.3, // height per metre the terrain may rise
  dh0: 0.3, dhMax: 2.5, // m: height a cell may stick out at the smallest / any window
  tolerance: 0.25, // m: a point this close to the ground surface is ground
  maxCells: 16_000_000,
});

/** Square minimum or maximum over a (2w+1)-wide window, separable (rows, then columns), in place. */
function filter2d(z, nx, ny, w, pick, tmp) {
  for (let y = 0; y < ny; y++) {
    const row = y * nx;
    for (let x = 0; x < nx; x++) {
      let v = z[row + x];
      for (let k = Math.max(0, x - w), e = Math.min(nx - 1, x + w); k <= e; k++) v = pick(v, z[row + k]);
      tmp[row + x] = v;
    }
  }
  for (let x = 0; x < nx; x++) {
    for (let y = 0; y < ny; y++) {
      let v = tmp[y * nx + x];
      for (let k = Math.max(0, y - w), e = Math.min(ny - 1, y + w); k <= e; k++) v = pick(v, tmp[k * nx + x]);
      z[y * nx + x] = v;
    }
  }
}

/** Fill NaN cells from their filled neighbours, ring by ring, so every cell gets a height. */
function fillHoles(z, nx, ny) {
  let todo = [];
  for (let i = 0; i < z.length; i++) if (Number.isNaN(z[i])) todo.push(i);
  while (todo.length) {
    const next = [], set = [];
    for (const i of todo) {
      const x = i % nx, y = (i - x) / nx;
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if ((dx || dy) && xx >= 0 && yy >= 0 && xx < nx && yy < ny) {
            const v = z[yy * nx + xx];
            if (!Number.isNaN(v)) { s += v; n++; }
          }
        }
      }
      if (n) set.push(i, s / n); else next.push(i);
    }
    if (!set.length) break; // nothing at all to fill from
    for (let k = 0; k < set.length; k += 2) z[set[k]] = set[k + 1];
    todo = next;
  }
}

export class GroundModel {
  /** min, max: [x, y] of the scan (real coordinates); the cell grows when the area would need too many cells. */
  constructor(min, max, p = GROUND) {
    this.p = p;
    const w = max[0] - min[0], h = max[1] - min[1];
    this.cell = Math.max(p.cell, Math.sqrt((w * h) / p.maxCells));
    const size = () => { this.nx = Math.max(1, Math.ceil(w / this.cell) + 1); this.ny = Math.max(1, Math.ceil(h / this.cell) + 1); };
    for (size(); this.nx * this.ny > p.maxCells; size()) this.cell *= 1.01;
    this.x0 = min[0]; this.y0 = min[1];
    this.low = new Float32Array(this.nx * this.ny).fill(NaN);
    this.surface = null;
  }

  cellOf(x, y) {
    const cx = Math.min(this.nx - 1, Math.max(0, Math.floor((x - this.x0) / this.cell)));
    const cy = Math.min(this.ny - 1, Math.max(0, Math.floor((y - this.y0) / this.cell)));
    return cy * this.nx + cx;
  }

  /** Heights relative to the first point: float32 keeps millimetres there, not on national-grid values. */
  addMin(x, y, z) {
    if (this.z0 === undefined) this.z0 = z;
    const i = this.cellOf(x, y), v = this.low[i], h = z - this.z0;
    if (Number.isNaN(v) || h < v) this.low[i] = h;
  }

  /** The ground surface: one height per cell. */
  build() {
    const { nx, ny, cell, p, low } = this;
    const surf = Float32Array.from(low);
    fillHoles(surf, nx, ny);
    const notGround = new Uint8Array(nx * ny);
    const tmp = new Float32Array(nx * ny), op = new Float32Array(nx * ny);
    let prev = 0;
    for (let w = 1; w * cell <= p.maxWindow; w *= 2) {
      op.set(surf);
      filter2d(op, nx, ny, w, Math.min, tmp);
      filter2d(op, nx, ny, w, Math.max, tmp);
      const dh = Math.min(p.dhMax, p.dh0 + p.slope * (w - prev) * cell);
      for (let i = 0; i < op.length; i++) {
        if (!Number.isNaN(low[i]) && low[i] - op[i] > dh) notGround[i] = 1;
        surf[i] = op[i];
      }
      prev = w;
    }
    const ground = new Float32Array(nx * ny);
    for (let i = 0; i < ground.length; i++) ground[i] = notGround[i] || Number.isNaN(low[i]) ? NaN : low[i];
    fillHoles(ground, nx, ny);
    this.surface = ground;
    this.low = null;
  }

  /** Height of the ground surface at (x, y): bilinear between cell centres. */
  heightAt(x, y) {
    const { nx, ny, cell, surface } = this;
    const fx = Math.min(nx - 1, Math.max(0, (x - this.x0) / cell - 0.5));
    const fy = Math.min(ny - 1, Math.max(0, (y - this.y0) / cell - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(nx - 1, x0 + 1), y1 = Math.min(ny - 1, y0 + 1);
    const tx = fx - x0, ty = fy - y0;
    const a = surface[y0 * nx + x0], b = surface[y0 * nx + x1], c = surface[y1 * nx + x0], d = surface[y1 * nx + x1];
    return this.z0 + (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  }

  isGround(x, y, z) {
    return Math.abs(z - this.heightAt(x, y)) <= this.p.tolerance;
  }
}

/**
 * Write the scan to a LAS file with the ground (2) found; points never classified, unassigned or ground before become
 * ground or unassigned (1), other classes stay. { kept, total, ground, corrupt } like the cleaning.
 */
export async function classifyGroundToLas({ dir, out, onProgress = () => {} }) {
  const meta = await readMetadata(dir);
  const { attributes, bytesPerPoint } = pointLayout(meta);
  const pos = attributes.position.offset;
  const [sx, sy, sz] = meta.scale, [ox, oy, oz] = meta.offset;
  const range = meta.attributes.find((a) => a.name === 'position');
  // The real extent of the points; older octrees only have the (cubic, larger) bounding box.
  const g = new GroundModel(range?.min ?? meta.boundingBox.min, range?.max ?? meta.boundingBox.max);
  await forEachNode(dir, meta, async (buf, n) => {
    for (let i = 0, p = pos; i < n; i++, p += bytesPerPoint) {
      g.addMin(buf.readInt32LE(p) * sx + ox, buf.readInt32LE(p + 4) * sy + oy, buf.readInt32LE(p + 8) * sz + oz);
    }
  }, (f) => onProgress(f * 0.45));
  g.build();
  onProgress(0.5);
  const writer = await LasWriter.create(out, meta);
  let total = 0, ground = 0;
  try {
    await forEachNode(dir, meta, async (buf, n) => {
      total += n;
      await writer.write(buf, n, () => true, (i, current) => {
        if (current > CLASS.ground) return current;
        const p = i * bytesPerPoint + pos;
        if (g.isGround(buf.readInt32LE(p) * sx + ox, buf.readInt32LE(p + 4) * sy + oy, buf.readInt32LE(p + 8) * sz + oz)) {
          ground++;
          return CLASS.ground;
        }
        return CLASS.unassigned;
      });
    }, (f) => onProgress(0.5 + f * 0.5));
  } finally {
    await writer.close();
  }
  return { kept: writer.count, total, ground, corrupt: 0 };
}
