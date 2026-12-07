// Noise preview: one sweep over a scan that counts, for every strength at once, how many points the noise cleaning
// would remove, and keeps where they are (x, y) for a map. Nothing is changed. Same grids and rules as denoise.js, so
// the numbers match a real cleaning exactly.
//
// The work is split over the CPU cores (on one thread the preview left most of the CPU idle): worker threads
// take every n-th octree node, count into grids in shared memory (atomic adds, so the counts are exact), wait for each
// other, then judge their nodes' points against the finished grids.
import { Worker } from 'node:worker_threads';
import { NOISE_LEVELS } from './denoise.js';
import { jobWorkers } from './parallel.js';

const LEVELS = Object.keys(NOISE_LEVELS);
const GRID_BYTES = 1 << 26; // as VoxelCounts

/** Cores for a sweep: all but one, so the server keeps answering, as memory allows (jobWorkers). */
export const sweepWorkers = () => jobWorkers({ reserveCores: 1 });

/**
 * { total, removed: { mild, medium, strong }, marks: { level: Float64Array [x0, y0, x1, y1, …] }, workers }. At most
 * maxMarks positions are kept per strength (the counts are always complete). onProgress(0…1); throwing from it stops
 * the sweep.
 */
export async function noiseSweep({ dir, onProgress = () => {}, maxMarks = 200_000, workers = sweepWorkers() }) {
  const cells = [...new Set(LEVELS.map((l) => NOISE_LEVELS[l].cell))];
  const grids = cells.map(() => new SharedArrayBuffer(GRID_BYTES));
  const pool = Array.from({ length: workers }, (_, k) => new Worker(new URL('./noisesweepworker.js', import.meta.url), {
    workerData: { dir, k, workers, cells, grids, maxMarks: Math.ceil(maxMarks / workers) },
  }));
  // Progress: each worker's bytes done of its own share, for each of the two passes.
  const done = new Array(workers).fill(0), total = new Array(workers).fill(0);
  const report = () => {
    const t = total.reduce((a, b) => a + b, 0);
    onProgress(t ? Math.min(1, done.reduce((a, b) => a + b, 0) / (2 * t)) : 0);
  };
  const step = (phase) => Promise.all(pool.map((w, k) => new Promise((resolve, reject) => {
    const onMsg = (m) => {
      if (m.type === 'progress') {
        done[k] = (phase === 'judge' ? total[k] : 0) + m.done; total[k] = m.total;
        try { report(); } catch (e) { reject(e); }
      } else if (m.type === 'done') { w.off('message', onMsg); w.off('error', reject); resolve(m); }
    };
    w.on('message', onMsg);
    w.once('error', reject);
    w.postMessage({ phase });
  })));
  try {
    await step('count'); // every worker has counted before anyone judges
    const parts = await step('judge');
    const removed = Object.fromEntries(LEVELS.map((l) => [l, parts.reduce((n, p) => n + p.removed[l], 0)]));
    const marks = Object.fromEntries(LEVELS.map((l) => {
      const all = Float64Array.from(parts.flatMap((p) => [...p.marks[l]]));
      return [l, all.subarray(0, Math.min(all.length, 2 * maxMarks))];
    }));
    return { total: parts.reduce((n, p) => n + p.total, 0), removed, marks, workers };
  } finally {
    await Promise.all(pool.map((w) => w.terminate()));
  }
}
