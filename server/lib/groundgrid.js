// A scan's ground surface for the viewer (Display → Height → from ground): the ground finder's surface on its grid,
// made small enough for a texture, saved beside the scan as ground.bin and rebuilt when the scan's octree changes.
// One build at a time in the background (one pass over the octree, like the first half of ground classification).
import fs from 'node:fs';
import path from 'node:path';
import { GroundModel } from './ground.js';
import { forEachNode, pointLayout, readMetadata } from './octree.js';

export const GRID_FILE = 'ground.bin';
export const MAX_SIDE = 1024; // cells per side: a texture any graphics card takes, about 4 MB

/** { x0, y0, z0, cell, nx, ny, heights } — heights (Float32Array, row by row from y0) relative to z0. */
export async function computeGroundGrid(dir, maxSide = MAX_SIDE) {
  const meta = await readMetadata(dir);
  const { attributes, bytesPerPoint } = pointLayout(meta);
  const pos = attributes.position.offset;
  const [sx, sy, sz] = meta.scale, [ox, oy, oz] = meta.offset;
  const range = meta.attributes.find((a) => a.name === 'position');
  const g = new GroundModel(range?.min ?? meta.boundingBox.min, range?.max ?? meta.boundingBox.max);
  await forEachNode(dir, meta, async (buf, n) => {
    for (let i = 0, p = pos; i < n; i++, p += bytesPerPoint) {
      g.addMin(buf.readInt32LE(p) * sx + ox, buf.readInt32LE(p + 4) * sy + oy, buf.readInt32LE(p + 8) * sz + oz);
    }
  });
  g.build();
  const grid = { x0: g.x0, y0: g.y0, z0: g.z0 ?? 0, cell: g.cell, nx: g.nx, ny: g.ny, heights: g.surface };
  return shrink(grid, maxSide);
}

/** Average f x f cells into one until both sides fit. */
function shrink(grid, maxSide) {
  const f = Math.ceil(Math.max(grid.nx, grid.ny) / maxSide);
  if (f <= 1) return grid;
  const nx = Math.ceil(grid.nx / f), ny = Math.ceil(grid.ny / f);
  const heights = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      let s = 0, n = 0;
      for (let y = j * f; y < Math.min(grid.ny, (j + 1) * f); y++) {
        for (let x = i * f; x < Math.min(grid.nx, (i + 1) * f); x++) {
          const v = grid.heights[y * grid.nx + x];
          if (Number.isFinite(v)) { s += v; n++; }
        }
      }
      heights[j * nx + i] = n ? s / n : 0;
    }
  }
  return { ...grid, cell: grid.cell * f, nx, ny, heights };
}

/** uint32 header length, the header as JSON ({ version, x0, y0, z0, cell, nx, ny }), then the float32 heights. */
export function encodeGrid(grid, version) {
  const head = Buffer.from(JSON.stringify({ version, x0: grid.x0, y0: grid.y0, z0: grid.z0, cell: grid.cell, nx: grid.nx, ny: grid.ny }));
  const pad = (4 - ((4 + head.length) % 4)) % 4; // heights start 4-byte aligned, so a Float32Array can view them
  const out = Buffer.alloc(4 + head.length + pad + grid.heights.length * 4);
  out.writeUInt32LE(head.length + pad, 0);
  head.copy(out, 4);
  out.fill(0x20, 4 + head.length, 4 + head.length + pad);
  Buffer.from(grid.heights.buffer, grid.heights.byteOffset, grid.heights.byteLength).copy(out, 4 + head.length + pad);
  return out;
}

export function decodeGrid(buf) {
  const len = buf.readUInt32LE(0);
  const head = JSON.parse(buf.subarray(4, 4 + len).toString());
  const bytes = buf.subarray(4 + len);
  const heights = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + head.nx * head.ny * 4));
  return { ...head, heights };
}

/**
 * get({ id, dir, version }) → { status: 'ready', data } (the encoded grid), { status: 'building' } (queued or
 * running; asking again changes nothing) or { status: 'failed', error } for that octree version.
 */
export function createGroundGrids({ build = computeGroundGrid } = {}) {
  const queue = [];
  const failed = new Map(); // `${id}:${version}` -> message
  let running = null;
  let idleWaiters = [];

  const key = (s) => `${s.id}:${s.version}`;
  const readSaved = (s) => {
    try {
      const data = fs.readFileSync(path.join(s.dir, GRID_FILE));
      return decodeGrid(data).version === s.version ? data : null;
    } catch { return null; }
  };

  async function pump() {
    if (running) return;
    while (queue.length) {
      running = queue.shift();
      try {
        const grid = await build(running.dir);
        const file = path.join(running.dir, GRID_FILE);
        fs.writeFileSync(`${file}.tmp`, encodeGrid(grid, running.version));
        fs.renameSync(`${file}.tmp`, file);
      } catch (e) {
        failed.set(key(running), e?.message ?? String(e));
      }
      running = null;
    }
    for (const w of idleWaiters) w();
    idleWaiters = [];
  }

  return {
    get(s) {
      const data = readSaved(s);
      if (data) return { status: 'ready', data };
      if (failed.has(key(s))) return { status: 'failed', error: failed.get(key(s)) };
      if (!(running && key(running) === key(s)) && !queue.some((q) => key(q) === key(s))) {
        queue.push({ ...s });
        queueMicrotask(pump);
      }
      return { status: 'building' };
    },
    /** Resolves when nothing is queued or building (tests). */
    idle() {
      return !running && !queue.length ? Promise.resolve() : new Promise((r) => idleWaiters.push(r));
    },
  };
}
