// One worker of filterOctreeParallel (parallel.js): reads the octree nodes at the given byte offsets, keeps the points
// inside the scan's extent that survive the deletions and lie inside the area outline, and writes them to its own LAS
// file. Brotli nodes are decompressed here, synchronously (the shared libuv pool has only 4 threads).
import fs from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import zlib from 'node:zlib';
import { insideTester } from './areas.js';
import { deletionsKeep } from './deletions.js';
import { VoxelCounts } from './denoise.js';
import { LasWriter } from './las.js';
import { forEachNode, pointLayout, readMetadata } from './octree.js';

const { dir, out, offsets, spec } = workerData;
const meta = await readMetadata(dir);
const { attributes, bytesPerPoint } = pointLayout(meta);
const pos = attributes.position.offset;
const [sx, sy, sz] = meta.scale, [ox, oy, oz] = meta.offset;
const range = meta.attributes.find((a) => a.name === 'position');
const tol = Math.max(...meta.scale);
const lo = (range?.min ?? [-Infinity, -Infinity, -Infinity]).map((v) => v - tol);
const hi = (range?.max ?? [Infinity, Infinity, Infinity]).map((v) => v + tol);
const survives = spec.deletions?.length ? deletionsKeep(spec.deletions, spec.origin ?? null) : null;
const inArea = spec.area ? insideTester(spec.area) : null;
const noise = spec.noise ? new VoxelCounts(spec.noise.cell, meta.offset, 26, spec.noise.grid) : null;
const mine = new Set(offsets);
const choose = (all) => all.filter((n) => mine.has(n.byteOffset));
const decompress = async (packed) => zlib.brotliDecompressSync(packed);
const progress = (_f, bytes) => parentPort.postMessage({ type: 'progress', bytes });

if (spec.count) {
  // Counting pass of the noise cleaning: every point into the shared grid, nothing written.
  const grid = new VoxelCounts(spec.count.cell, meta.offset, 26, spec.count.grid);
  let total = 0;
  await forEachNode(dir, meta, (buf, n) => {
    total += n;
    for (let i = 0, o = pos; i < n; i++, o += bytesPerPoint) {
      grid.addShared(buf.readInt32LE(o) * sx + ox, buf.readInt32LE(o + 4) * sy + oy, buf.readInt32LE(o + 8) * sz + oz);
    }
  }, progress, null, choose, decompress);
  parentPort.postMessage({ type: 'done', result: { file: out, kept: 0, total, corrupt: 0 } });
} else {
  const writer = await LasWriter.create(out, meta, { flipXY: spec.flipXY === true });
  let total = 0, corrupt = 0;
  try {
    await forEachNode(dir, meta, async (buf, n) => {
      total += n;
      await writer.write(buf, n, (i) => {
        const p = i * bytesPerPoint + pos;
        const x = buf.readInt32LE(p) * sx + ox, y = buf.readInt32LE(p + 4) * sy + oy, z = buf.readInt32LE(p + 8) * sz + oz;
        if (!(x >= lo[0] && x <= hi[0] && y >= lo[1] && y <= hi[1] && z >= lo[2] && z <= hi[2])) { corrupt++; return false; }
        if (inArea && !inArea(x, y)) return false;
        if (noise && noise.around(x, y, z, spec.noise.min) < spec.noise.min) return false;
        return survives ? survives(x, y, z) : true;
      });
    }, progress, null, choose, decompress);
  } finally {
    await writer.close();
  }
  const kept = writer.count;
  if (!kept) fs.rmSync(out, { force: true });
  parentPort.postMessage({ type: 'done', result: { file: out, kept, total, corrupt } });
}
