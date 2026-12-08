// The heavy "octree → LAS" step (Apply cleaning, cutting work areas, re-encoding) on several CPU cores: worker
// threads (filterworker.js) each read their share of the octree's nodes, filter them and write their own LAS part.
// PotreeConverter takes several input files, so the parts are never merged. One thread used about 1.3 of 8 cores.
import fs from 'node:fs';
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { NOISE_LEVELS } from './denoise.js';
import { readMetadata, readNodes } from './octree.js';

const GRID_BYTES = 1 << 26; // as VoxelCounts

const readText = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const NO_LIMIT = 2 ** 60; // cgroup v1 writes "no limit" as a number near 2^63

/** A cgroup folder and its parents up to `root` (limits apply at every level). */
function cgroupLevels(root, rel) {
  const parts = rel.split('/').filter(Boolean);
  return parts.map((_, i) => `${root}/${parts.slice(0, parts.length - i).join('/')}`).concat(root);
}

/**
 * The limits of the cgroups this process runs in (a container, an LXC guest, a systemd service with MemoryMax or
 * CPUQuota): { cpus, memBytes } free under the tightest level, Infinity where there is none. cgroup v2 and v1.
 */
function cgroupLimits(read) {
  let cpus = Infinity;
  let memBytes = Infinity;
  const num = (p) => { const t = read(p); return t === null ? null : Number(t.trim().split(/\s+/)[0]); };
  for (const line of (read('/proc/self/cgroup') ?? '').split('\n')) {
    const m = /^\d+:([^:]*):(.*)$/.exec(line);
    if (!m) continue;
    const [, controllers, rel] = m;
    if (controllers === '') { // v2
      for (const dir of cgroupLevels('/sys/fs/cgroup', rel)) {
        const max = num(`${dir}/memory.max`); // NaN for "max"
        const cur = num(`${dir}/memory.current`);
        if (Number.isFinite(max)) memBytes = Math.min(memBytes, max - (cur ?? 0));
        const cpu = read(`${dir}/cpu.max`)?.trim().split(/\s+/);
        if (cpu && cpu[0] !== 'max') cpus = Math.min(cpus, Number(cpu[0]) / Number(cpu[1] || 100000));
      }
      continue;
    }
    const names = controllers.split(',');
    if (names.includes('memory')) {
      for (const dir of cgroupLevels('/sys/fs/cgroup/memory', rel)) {
        const max = num(`${dir}/memory.limit_in_bytes`);
        if (max !== null && max < NO_LIMIT) memBytes = Math.min(memBytes, max - (num(`${dir}/memory.usage_in_bytes`) ?? 0));
      }
    }
    if (names.includes('cpu')) {
      for (const dir of cgroupLevels(`/sys/fs/cgroup/${controllers}`, rel)) {
        const quota = num(`${dir}/cpu.cfs_quota_us`);
        if (quota !== null && quota > 0) cpus = Math.min(cpus, quota / (num(`${dir}/cpu.cfs_period_us`) || 100000));
      }
    }
  }
  return { cpus, memBytes };
}

/**
 * This machine now: usable cores and the memory the kernel can hand out (MemAvailable; free memory elsewhere), both
 * within the limits of a container or service (cgroups) when those are tighter than the host. `cores` and `read`
 * stand in for the system in tests.
 */
export function machine({ cores = os.availableParallelism?.() ?? os.cpus().length, read = readText } = {}) {
  let availBytes = os.freemem();
  const mem = /^MemAvailable:\s+(\d+) kB/m.exec(read('/proc/meminfo') ?? '');
  if (mem) availBytes = Number(mem[1]) * 1024;
  const limits = cgroupLimits(read);
  return {
    cores: Math.max(1, Math.min(cores, Math.floor(limits.cpus))),
    availBytes: Math.max(0, Math.min(availBytes, limits.memBytes)),
  };
}

/**
 * Workers for a heavy job, sized from the machine at the time it starts: the cores less `reserveCores` (the web
 * server, PotreeConverter's own threads), and no more than fit in the available memory after `reserveBytes` for the
 * server and the system, at `perWorkerBytes` each. At least 1.
 */
export function jobWorkers({ reserveCores = 2, perWorkerBytes = 512 * 2 ** 20, reserveBytes = 2 * 2 ** 30 } = {}, m = machine()) {
  const byCores = m.cores - reserveCores;
  const byMemory = Math.floor((m.availBytes - reserveBytes) / perWorkerBytes);
  return Math.max(1, Math.min(byCores, byMemory));
}

/** Workers for one octree → LAS job: every core but two, as memory allows. */
export const defaultWorkers = () => jobWorkers({ reserveCores: 2 });

/**
 * spec (plain data, sent to the workers): { deletions?: [{ mode, shape }], origin?: [x, y, z], area?: [[x, y], …],
 * noise?: { cell, min, grid } }. A point is written when it is inside the scan's extent, survives the deletions, lies
 * inside the area outline and has enough neighbours in the noise grid (a SharedArrayBuffer of VoxelCounts).
 * spec.count = { cell, grid }: count every point into the shared grid instead (no LAS).
 * spec.lowest = { shape, keys }: each ground cell's lowest height into the shared keys instead (no LAS; ground.js).
 * spec.ground = { shape, surface }: every point written, classified against the ground surface (ground.js).
 * touches(min, max): skip nodes that cannot hold a kept point (read here, before the split).
 * onProgress(fraction, bytesRead, bytesTotal) may throw to stop (the Stop button): the workers end and that error
 * is thrown here. Returns { files: LAS parts with points (out-1.las, out-2.las, …), kept, total, corrupt }.
 */
export async function filterOctreeParallel({ dir, out, spec = {}, touches = null, workers = defaultWorkers(), onProgress = () => {} }) {
  const meta = await readMetadata(dir);
  const nodes = await readNodes(dir, meta, touches);
  const totalBytes = nodes.reduce((s, n) => s + n.byteSize, 0) || 1;
  // Biggest nodes first, each to the least loaded worker: shares of about the same size.
  const count = Math.max(1, Math.min(workers, nodes.length));
  const shares = Array.from({ length: count }, () => ({ offsets: [], bytes: 0 }));
  for (const n of [...nodes].sort((a, b) => b.byteSize - a.byteSize)) {
    const s = shares.reduce((a, b) => (b.bytes < a.bytes ? b : a));
    s.offsets.push(n.byteOffset);
    s.bytes += n.byteSize;
  }
  const base = out.replace(/\.las$/i, '');
  const done = new Array(count).fill(0);
  let last = 0;
  let stopped = null;
  const started = [];
  const report = () => {
    const sum = done.reduce((a, b) => a + b, 0);
    const f = Math.min(1, sum / totalBytes);
    if (f <= last || stopped) return;
    last = f;
    try { onProgress(f, sum, totalBytes); } catch (err) {
      stopped = err;
      for (const w of started) void w.terminate();
    }
  };
  const running = shares.map((share, i) => new Promise((resolve, reject) => {
    const w = new Worker(new URL('./filterworker.js', import.meta.url), {
      workerData: { dir, out: `${base}-${i + 1}.las`, offsets: share.offsets, spec },
    });
    started.push(w);
    w.on('message', (m) => {
      if (m.type === 'progress') { done[i] = m.bytes; report(); } else if (m.type === 'done') resolve(m.result);
    });
    w.on('error', reject);
    w.on('exit', (code) => { if (code !== 0) reject(new Error(`A filter worker stopped (exit code ${code}).`)); });
  }));
  let results;
  try {
    results = await Promise.all(running);
  } catch (err) {
    // One worker failed: the others' parts are useless (the caller removes its temporary folder).
    await Promise.all(started.map((w) => w.terminate()));
    throw stopped ?? err;
  }
  if (stopped) throw stopped;
  onProgress(1, totalBytes, totalBytes);
  return {
    files: results.filter((r) => r.kept > 0).map((r) => r.file),
    kept: results.reduce((s, r) => s + r.kept, 0),
    total: results.reduce((s, r) => s + r.total, 0),
    corrupt: results.reduce((s, r) => s + r.corrupt, 0),
    ground: results.reduce((s, r) => s + (r.ground ?? 0), 0),
  };
}

/**
 * Noise cleaning (denoise.js rules) on several cores: the workers count their share of the points into one grid in
 * shared memory (atomic adds: the same counts as one thread), then keep the points with enough neighbours.
 * Returns what filterOctreeParallel returns; progress: counting is the first half.
 */
export async function denoiseOctreeParallel({ dir, out, level, workers = defaultWorkers(), onProgress = () => {} }) {
  const p = NOISE_LEVELS[level];
  if (!p) throw new Error(`Unknown noise cleaning strength: ${level}`);
  const grid = new SharedArrayBuffer(GRID_BYTES);
  await filterOctreeParallel({ dir, out, workers, spec: { count: { cell: p.cell, grid } }, onProgress: (f, d, t) => onProgress(f / 2, d, t) });
  return filterOctreeParallel({ dir, out, workers, spec: { noise: { cell: p.cell, min: p.min, grid } }, onProgress: (f, d, t) => onProgress(0.5 + f / 2, d, t) });
}
