// Point cloud export jobs: one at a time, in the background; the file waits in TP_HOME/exports for a day, then goes.
// A job: { id, userId, projectId, name, format, state: 'waiting'|'running'|'ready'|'failed', percent, points, size, error }.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportPointsToLas, lasToLaz } from './pointexport.js';

const LAS2LAZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../tools/las2laz.py');
const KEEP_MS = 24 * 3600 * 1000;

export function createPointExports({ cfg, toLas = exportPointsToLas, toLaz = lasToLaz, now = () => Date.now() }) {
  const dir = cfg.exportsDir;
  const jobs = new Map();
  const queue = [];
  let running = false;
  fs.rmSync(dir, { recursive: true, force: true }); // files of an earlier run: their jobs are gone
  fs.mkdirSync(dir, { recursive: true });

  const fileOf = (job) => path.join(dir, `${job.id}.${job.format}`);
  const drop = (job) => {
    jobs.delete(job.id);
    for (const f of [fileOf(job), path.join(dir, `${job.id}.tmp.las`)]) fs.rmSync(f, { force: true });
  };

  async function runOne(job, spec) {
    job.state = 'running';
    const las = job.format === 'las' ? fileOf(job) : path.join(dir, `${job.id}.tmp.las`);
    const share = job.format === 'las' ? 1 : 0.6;
    try {
      const r = await toLas({ ...spec, out: las, onProgress: (f) => { job.percent = Math.floor(100 * share * f); } });
      job.points = r.points;
      if (!r.points) throw new Error('No points to export: nothing is inside, or no point has the chosen classes.');
      if (job.format === 'laz') {
        await toLaz({ python: cfg.python, script: LAS2LAZ, src: las, dst: fileOf(job), onProgress: (f) => { job.percent = Math.floor(60 + 40 * f); } });
        await fsp.rm(las, { force: true });
      }
      job.size = (await fsp.stat(fileOf(job))).size;
      job.state = 'ready';
      job.percent = 100;
      job.doneAt = now();
    } catch (e) {
      job.state = 'failed';
      job.error = e.message;
      job.doneAt = now();
      for (const f of [las, fileOf(job)]) await fsp.rm(f, { force: true });
    }
  }

  async function pump() {
    if (running) return;
    running = true;
    try {
      while (queue.length) {
        const { job, spec } = queue.shift();
        if (jobs.has(job.id)) await runOne(job, spec);
      }
    } finally { running = false; }
  }

  return {
    /** spec: { dirs, inside?, touches?, classes? } for exportPointsToLas. */
    start({ userId, projectId, name, format }, spec) {
      for (const j of [...jobs.values()]) if (j.doneAt && now() - j.doneAt > KEEP_MS) drop(j);
      const job = { id: randomUUID(), userId, projectId, name: `${name}.${format}`, format, state: 'waiting', percent: 0, points: null, size: null, error: null };
      jobs.set(job.id, job);
      queue.push({ job, spec });
      void pump();
      return job;
    },
    get: (id) => jobs.get(id) ?? null,
    list: (userId, projectId) => [...jobs.values()].filter((j) => j.userId === userId && j.projectId === projectId),
    file: (job) => fileOf(job),
    remove: (job) => drop(job),
    /** Resolves when nothing waits or runs (tests). */
    async idle() { while (running || queue.length) await new Promise((r) => setTimeout(r, 10)); },
  };
}
