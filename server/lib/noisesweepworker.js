// One worker of the noise preview sweep (noisepreview.js): its share of the octree nodes (every workers-th), counted
// into the shared grids, then judged against them.
import { parentPort, workerData } from 'node:worker_threads';
import { NOISE_LEVELS, VoxelCounts } from './denoise.js';
import { forEachNode, pointLayout, readMetadata } from './octree.js';

const { dir, k, workers, cells, grids, maxMarks } = workerData;
const LEVELS = Object.keys(NOISE_LEVELS);
const meta = await readMetadata(dir);
const { attributes, bytesPerPoint } = pointLayout(meta);
const pos = attributes.position.offset;
const [sx, sy, sz] = meta.scale, [ox, oy, oz] = meta.offset;
const counts = cells.map((c, i) => new VoxelCounts(c, meta.offset, 26, grids[i]));
const rules = LEVELS.map((l) => ({ level: l, grid: counts[cells.indexOf(NOISE_LEVELS[l].cell)], min: NOISE_LEVELS[l].min }));
const mine = (nodes) => nodes.filter((_, i) => i % workers === k);
const each = (fn) => async (buf, n) => {
  for (let i = 0, o = pos; i < n; i++, o += bytesPerPoint) {
    fn(buf.readInt32LE(o) * sx + ox, buf.readInt32LE(o + 4) * sy + oy, buf.readInt32LE(o + 8) * sz + oz);
  }
};
let last = 0;
const progress = (f, done, total) => {
  const now = Date.now();
  if (now - last > 250 || done === total) { last = now; parentPort.postMessage({ type: 'progress', done, total }); }
};

parentPort.on('message', async ({ phase }) => {
  if (phase === 'count') {
    await forEachNode(dir, meta, each((x, y, z) => { for (const g of counts) g.addShared(x, y, z); }), progress, null, mine);
    parentPort.postMessage({ type: 'done' });
    return;
  }
  let total = 0;
  const removed = Object.fromEntries(LEVELS.map((l) => [l, 0]));
  const marks = Object.fromEntries(LEVELS.map((l) => [l, []]));
  await forEachNode(dir, meta, each((x, y, z) => {
    total++;
    for (const r of rules) {
      if (r.grid.around(x, y, z, r.min) >= r.min) continue;
      removed[r.level]++;
      if (marks[r.level].length < 2 * maxMarks) marks[r.level].push(x, y);
    }
  }), progress, null, mine);
  parentPort.postMessage({ type: 'done', total, removed, marks: Object.fromEntries(LEVELS.map((l) => [l, Float64Array.from(marks[l])])) });
});
