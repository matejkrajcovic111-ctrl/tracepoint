// Conversion queue: one PotreeConverter run at a time. Each scan becomes a Potree 2 octree (BROTLI encoding) in
// <projectsDir>/<projectId>/scans/<scanId>/. Progress lines and status changes go to listeners
// (the WebSocket hub sends them to the master's browser).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { extentTouches } from './areas.js';
import { applyDone, pendingFor } from './deletions.js';
import { denoiseOctreeParallel, filterOctreeParallel } from './parallel.js';
import { classifyGroundToLas } from './ground.js';
import { classifyAiToLas } from './aiclassify.js';
import { noiseSweep } from './noisepreview.js';
import { moveToTrash } from './trash.js';
import { filesArePositiveJtsk, flipPhotoIndexes, flipPositiveProjects } from './flipjtsk.js';
import { flipExtent, isPositiveJtsk } from '../../shared/jtsk.js';

/** Where a project's noise previews are kept: <project>/noise-preview/<scanId>.json and <scanId>-<level>.bin. */
export function previewDir(cfg, projectId) {
  return path.join(cfg.projectsDir, String(projectId), 'noise-preview');
}

/** A preview belongs to one state of a scan: its conversion time and point count. */
export const previewKey = (scan) => `${scan.converted_at}|${scan.point_count}`;

/** Thrown from a progress callback when a master stopped the job. */
class Stopped extends Error {}

export function scanDir(cfg, projectId, scanId) {
  return path.join(cfg.projectsDir, String(projectId), 'scans', String(scanId));
}

/** The version segment of an octree's data address: its conversion time, digits only. */
export const octreeVersion = (time) => `v${String(time ?? '').replace(/\D/g, '')}`;

/** The work areas of a project whose polygon a scan's extent (real coordinates) touches. */
export function areasTouching(db, projectId, min, max) {
  if (!min || !max || min.some((v) => v == null)) return [];
  return db.prepare('SELECT id, polygon FROM areas WHERE project_id = ?').all(projectId)
    .filter((a) => extentTouches(JSON.parse(a.polygon), min, max)).map((a) => a.id);
}

/** Work areas used to have their own cut cloud in <project>/areas; the viewer hides the outside now. Frees the disk. */
export function removeAreaClouds(cfg) {
  let projects = [];
  try { projects = fs.readdirSync(cfg.projectsDir); } catch { return; }
  for (const p of projects) {
    try { fs.rmSync(path.join(cfg.projectsDir, p, 'areas'), { recursive: true, force: true }); } catch { /* next start */ }
  }
}

const NORMALS_PY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../tools/normals.py');
const NORMAL_NAMES = ['NormalX', 'NormalY', 'NormalZ'];
/**
 * Disk a scan's normals need while they are added to an existing octree, per point: its LAS export (about 34 B),
 * normals.py's working files (about 23 B) and LAZ output (about 11 B), then the new octree (about 11 B), measured on
 * a 24.9 M point scan; plus a margin that stays free for everything else.
 */
export const NORMALS_BYTES_PER_POINT = 80;
export const NORMALS_MARGIN = 2e9;

/** Whether an octree's metadata.json carries per-point normals (shading in the viewer). */
export const hasNormals = (metadata) => NORMAL_NAMES.every((n) => (metadata?.attributes || []).some((a) => a.name === n));

/**
 * tools/normals.py on LAS/LAZ parts: the same parts as LAZ with NormalX/Y/Z, in `out`. Throws with the script's last
 * error line (scipy missing, not enough disk, …).
 */
export function computeNormals({ cfg, files, out, onProgress = () => {} }) {
  return new Promise((resolve, reject) => {
    const [cmd, args] = lowPriority(cfg.python, [NORMALS_PY, '--out', out, ...files]);
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let last = '', err = '', rest = '';
    child.stdout.on('data', (chunk) => {
      const lines = (rest + chunk.toString('utf8')).split(/\r?\n/);
      rest = lines.pop();
      for (const l of lines) {
        const m = /^progress (\d+)$/.exec(l.trim());
        if (m) onProgress(Number(m[1]) / 100); else if (l.trim()) last = l.trim();
      }
    });
    child.stderr.on('data', (chunk) => { err = (err + chunk.toString('utf8')).slice(-4000); });
    child.on('error', (e) => reject(new Error(`normals could not start (${cfg.python}): ${e.message}`)));
    child.on('close', (code) => {
      if (rest.trim()) last = rest.trim();
      if (code !== 0) {
        const lines = err.trim().split(/\r?\n/);
        return reject(new Error(lines[lines.length - 1] || `normals stopped with exit code ${code}`));
      }
      try { resolve(JSON.parse(last)); } catch { reject(new Error('normals gave no output files')); }
    });
  });
}

/** Whether the server's Python can compute normals (numpy, scipy and laspy installed). */
export function pythonHasNormals(cfg) {
  return new Promise((resolve) => {
    const child = spawn(cfg.python, ['-c', 'import numpy, scipy.spatial, laspy'], { stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
}

/** Real extent and point count from a Potree 2 metadata.json (the octree's boundingBox is the cubic root). */
export function readOctreeInfo(metadata) {
  const pos = (metadata.attributes || []).find((a) => a.name === 'position');
  const min = pos?.min || metadata.boundingBox?.min;
  const max = pos?.max || metadata.boundingBox?.max;
  if (!Array.isArray(min) || !Array.isArray(max) || min.length !== 3 || max.length !== 3) {
    throw new Error('metadata.json has no position range');
  }
  return { points: Number(metadata.points) || 0, min, max };
}

/** Free bytes on the disk that holds dir. */
async function freeDiskBytes(dir) {
  const st = await fsp.statfs(dir);
  return st.bavail * st.bsize;
}

/** The encoding an octree folder's metadata.json names (DEFAULT when it names none), or null without one. */
const encodingOf = (dir) => {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'metadata.json'), 'utf8')).encoding || 'DEFAULT'; } catch { return null; }
};

export function createConverter({ cfg, db, onEvent = () => {}, run = runPotreeConverter, denoiseToLas = denoiseOctreeParallel, classifiers = null, sweep = noiseSweep, filterParts = filterOctreeParallel, freeBytes = freeDiskBytes,
  addNormals = (o) => computeNormals({ cfg, ...o }), normalsAvailable = () => pythonHasNormals(cfg) }) {
  const queue = [];
  let busy = false;
  let current = null; // the job being worked on
  const runs = new Map(); // projectId -> scan ids of the noise cleaning started from the start page
  const previews = new Map(); // projectId -> scan ids of the running noise preview
  let sweepPercent = 0;
  let classifyPercent = 0;
  const classifyWith = classifiers ?? {
    ground: classifyGroundToLas,
    ai: (o) => classifyAiToLas({ ...o, url: cfg.classifyUrl }),
  };
  /** trashId: the bin item holding the octree from before this cleaning (null: nothing was removed). */
  const markDenoised = (scanId, level, trashId) => db.prepare(`UPDATE scans SET denoise_level = ?, denoise_trash_id = ?,
      denoised_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`).run(level, trashId, scanId);
  const logs = new Map(); // scanId -> last lines
  let normalsOk = null; // whether the server can make normals, checked once
  const canNormals = () => (normalsOk ??= Promise.resolve().then(normalsAvailable).catch(() => false));

  const emit = (scanId, event) => {
    onEvent({ scanId, ...event });
    // The workers of the areas the scan touches reload it (it became ready, is being rebuilt, or failed).
    if (event.type !== 'status') return;
    const s = db.prepare('SELECT project_id, min_x, min_y, min_z, max_x, max_y, max_z FROM scans WHERE id = ?').get(scanId);
    if (!s) return;
    for (const areaId of areasTouching(db, s.project_id, [s.min_x, s.min_y, s.min_z], [s.max_x, s.max_y, s.max_z])) onEvent({ areaId, type: 'area-status' });
  };
  const log = (scanId, line) => {
    const list = logs.get(scanId) || [];
    list.push(line);
    if (list.length > 200) list.shift();
    logs.set(scanId, list);
    emit(scanId, { type: 'log', line });
  };
  const setStatus = (scanId, status, extra = {}) => {
    db.prepare('UPDATE scans SET status = ?, error = ? WHERE id = ?').run(status, extra.error ?? null, scanId);
    emit(scanId, { type: 'status', status, error: extra.error ?? null });
  };

  /** A scan that is not deleted and whose project is not in the bin either. */
  const liveScan = (scanId) => db.prepare(`SELECT s.* FROM scans s JOIN projects p ON p.id = s.project_id
    WHERE s.id = ? AND s.deleted_at IS NULL AND p.deleted_at IS NULL`).get(scanId);

  async function convert(scanId) {
    const scan = liveScan(scanId);
    if (!scan) return;
    const files = JSON.parse(scan.source_files).map((f) => f.path);
    const missing = files.filter((f) => !fs.existsSync(f));
    const out = scanDir(cfg, scan.project_id, scanId);
    if (missing.length) {
      // E.g. the server stopped during a cleaning: the octree is still the old one, keep it.
      if (scan.converted_at && fs.existsSync(path.join(out, 'metadata.json'))) {
        log(scanId, 'The interrupted job left the scan unchanged.');
        setStatus(scanId, 'ready');
        return;
      }
      setStatus(scanId, 'failed', { error: 'The uploaded file is no longer on the server. Upload it again.' });
      return;
    }
    await fsp.rm(out, { recursive: true, force: true });
    await fsp.mkdir(out, { recursive: true });
    setStatus(scanId, 'converting');
    const normalsDir = path.join(cfg.uploadsDir, randomUUID());
    const turnDir = path.join(cfg.uploadsDir, randomUUID());
    try {
      const parts = filesArePositiveJtsk(files) ? await turned(scanId, files, turnDir) : files;
      const inputs = await withNormals(scanId, parts, normalsDir);
      await run({ cfg, files: inputs, out, onLine: (l) => log(scanId, l) });
      const meta = JSON.parse(await fsp.readFile(path.join(out, 'metadata.json'), 'utf8'));
      const info = readOctreeInfo(meta);
      // The upload goes before the scan is marked ready, so "ready" means the job has fully finished.
      for (const f of files) await fsp.rm(path.dirname(f), { recursive: true, force: true });
      db.prepare(`UPDATE scans SET status = 'ready', error = NULL, point_count = ?,
          min_x = ?, min_y = ?, min_z = ?, max_x = ?, max_y = ?, max_z = ?,
          converted_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`)
        .run(info.points, ...info.min, ...info.max, scanId);
      // The project origin (render offset) is set once, from the first converted scan.
      db.prepare(`UPDATE projects SET origin_x = ?, origin_y = ?, origin_z = ?
          WHERE id = ? AND origin_x IS NULL`)
        .run(Math.floor(info.min[0]), Math.floor(info.min[1]), Math.floor(info.min[2]), scan.project_id);
      emit(scanId, { type: 'status', status: 'ready', error: null });
    } catch (err) {
      log(scanId, `ERROR: ${err.message}`);
      // A half-written octree can be gigabytes; the upload stays, so Retry starts clean.
      await fsp.rm(out, { recursive: true, force: true }).catch(() => {});
      setStatus(scanId, 'failed', { error: err.message });
    } finally {
      await fsp.rm(normalsDir, { recursive: true, force: true }).catch(() => {});
      await fsp.rm(turnDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * Uploaded files in positive S-JTSK (shared/jtsk.js): converted once as they are, then read back turned (x, y
   * negated, losslessly) into LAS parts in dir, which are converted for real. LAZ needs no decompressor of our own.
   */
  async function turned(scanId, files, dir) {
    log(scanId, 'Coordinates: positive S-JTSK, turning them negative (every project keeps them negative)');
    const octree = path.join(dir, 'octree');
    await fsp.mkdir(octree, { recursive: true });
    await run({ cfg, files, out: octree, onLine: (l) => log(scanId, l) });
    const r = await filterParts({ dir: octree, out: path.join(dir, 'turned.las'), spec: { flipXY: true }, onProgress: tenths(scanId, 'EXPORT') });
    await fsp.rm(octree, { recursive: true, force: true });
    if (!r.files.length) throw new Error('The scan has no points.');
    return r.files;
  }

  /**
   * A ready scan whose octree is still positive S-JTSK (from before uploads were turned) is turned: its octree to
   * LAS parts turned, normals, a new octree beside the old one, swapped in when it matches. The scan shows as
   * converting meanwhile (its project's drawing is already turned, flipPositiveProjects).
   */
  async function flipScan(job) {
    const s = liveScan(job.id);
    if (!s || s.status !== 'ready') return;
    const dir = scanDir(cfg, s.project_id, job.id);
    let oldMeta;
    try { oldMeta = JSON.parse(await fsp.readFile(path.join(dir, 'metadata.json'), 'utf8')); } catch { return; }
    const before = readOctreeInfo(oldMeta);
    if (!isPositiveJtsk(before.min, before.max)) return;
    const say = (l) => log(job.id, l);
    const need = NORMALS_BYTES_PER_POINT * (Number(oldMeta.points) || 0) + NORMALS_MARGIN;
    if ((await freeBytes(cfg.uploadsDir)) < need) {
      say(`Coordinates: not enough free disk space to turn this scan negative (need ${(need / 1e9).toFixed(1)} GB).`);
      return;
    }
    setStatus(job.id, 'converting');
    say('Coordinates: turning this scan from positive S-JTSK to negative (every project keeps them negative)');
    const tmp = path.join(cfg.uploadsDir, randomUUID());
    const out = `${dir}.new`;
    try {
      await fsp.mkdir(tmp, { recursive: true });
      const r = await filterParts({ dir, out: path.join(tmp, 'turned.las'), spec: { flipXY: true }, onProgress: tenths(job.id, 'EXPORT') });
      const inputs = await withNormals(job.id, r.files, path.join(tmp, 'withnormals'));
      if (inputs !== r.files) for (const f of r.files) await fsp.rm(f, { force: true });
      await fsp.rm(out, { recursive: true, force: true });
      await fsp.mkdir(out, { recursive: true });
      await run({ cfg, files: inputs, out, onLine: (l) => log(job.id, l) });
      const info = readOctreeInfo(JSON.parse(await fsp.readFile(path.join(out, 'metadata.json'), 'utf8')));
      const want = flipExtent(before.min, before.max);
      const tol = Math.max(...(oldMeta.scale || [0.001]));
      const same = info.points === r.kept &&
        [0, 1, 2].every((k) => Math.abs(info.min[k] - want.min[k]) <= tol && Math.abs(info.max[k] - want.max[k]) <= tol);
      if (!same) throw new Error('the turned scan does not match; the old one is kept.');
      if (!liveScan(job.id)) { await fsp.rm(out, { recursive: true, force: true }); return; }
      await fsp.rename(dir, `${dir}.old`);
      await fsp.rename(out, dir);
      await fsp.rm(`${dir}.old`, { recursive: true, force: true });
      // A new conversion time (to the millisecond) gives the octree a new address, so browsers do not show the old one.
      db.prepare(`UPDATE scans SET point_count = ?, min_x = ?, min_y = ?, min_z = ?, max_x = ?, max_y = ?, max_z = ?,
          converted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(info.points, ...info.min, ...info.max, job.id);
      say('Coordinates: turned negative');
    } catch (err) {
      say(`Coordinates: ${err.message}`);
      await fsp.rm(out, { recursive: true, force: true }).catch(() => {});
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
      if (liveScan(job.id)) setStatus(job.id, 'ready');
    }
  }

  /** Queue a 'flip' for every live scan whose octree is positive S-JTSK (the job checks again when it runs). */
  function queueFlips() {
    const rows = db.prepare(`SELECT s.id, s.project_id FROM scans s JOIN projects p ON p.id = s.project_id
        WHERE s.deleted_at IS NULL AND p.deleted_at IS NULL ORDER BY s.id`).all();
    for (const r of rows) {
      let info;
      try { info = readOctreeInfo(JSON.parse(fs.readFileSync(path.join(scanDir(cfg, r.project_id, r.id), 'metadata.json'), 'utf8'))); } catch { continue; }
      if (isPositiveJtsk(info.min, info.max) && !queue.some((j) => j.type === 'flip' && j.id === r.id)) queue.push({ type: 'flip', id: r.id, scanId: r.id });
    }
  }
  const flipPositive = () => { queueFlips(); return pump(); };

  /**
   * The files to convert: the parts with normals added (in dir), or the parts as they are when normals cannot be
   * made here (no scipy, not enough disk, an error); the scan then converts as before, without shading.
   */
  async function withNormals(scanId, files, dir) {
    if (!(await canNormals())) return files;
    log(scanId, 'Normals: computing (for shading)');
    let step = -1;
    try {
      return await addNormals({ files, out: dir, onProgress: (f) => {
        const pct = Math.floor(f * 10) * 10;
        if (pct !== step) { step = pct; log(scanId, `[NORMALS ${pct}%]`); }
      } });
    } catch (err) {
      log(scanId, `Converting without normals: ${err.message}`);
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
      return files;
    }
  }

  /**
   * Normals for an existing scan, in the background: its octree to LAS, normals, a new octree beside the old one
   * (the scan stays viewable), swapped in when it matches. The old one is not kept in the bin (same points, nothing
   * to undo); repairReencodes puts things right after a stop. Skipped when the disk is short.
   */
  async function normalsFor(job) {
    try { await addNormalsToScan(job); } finally {
      // However it ended (added, skipped, failed): the browsers read the scan again, which clears its progress.
      if (liveScan(job.id)) emit(job.id, { type: 'status', status: 'ready', error: null });
    }
  }

  /** Logs `[${tag} n%]` each 10 % of a phase (fraction 0–1), for the scan list and normalsState. */
  const tenths = (id, tag) => {
    let step = -1;
    return (f) => { const pct = Math.floor(f * 10) * 10; if (pct !== step) { step = pct; log(id, `[${tag} ${pct}%]`); } };
  };

  async function addNormalsToScan(job) {
    const target = reencodeTarget(job);
    if (!target) return;
    const { dir } = target;
    const readMeta = async () => JSON.parse(await fsp.readFile(path.join(dir, 'metadata.json'), 'utf8'));
    let oldMeta;
    try { oldMeta = await readMeta(); } catch { return; }
    if (hasNormals(oldMeta)) return;
    const say = (l) => log(job.id, l);
    const need = NORMALS_BYTES_PER_POINT * (Number(oldMeta.points) || 0) + NORMALS_MARGIN;
    if ((await freeBytes(cfg.uploadsDir)) < need) {
      say(`Normals: not enough free disk space (need ${(need / 1e9).toFixed(1)} GB); the scan is left as it is.`);
      return;
    }
    say('Normals: adding them to the scan (for shading)');
    const tmp = path.join(cfg.uploadsDir, randomUUID());
    const out = `${dir}.new`;
    try {
      await fsp.mkdir(tmp, { recursive: true });
      const r = await filterParts({ dir, out: path.join(tmp, 'normals.las'), spec: {}, onProgress: tenths(job.id, 'EXPORT') });
      const outs = await addNormals({ files: r.files, out: path.join(tmp, 'withnormals'), onProgress: tenths(job.id, 'NORMALS') });
      // The LAS parts are not needed any more: their disk goes to the conversion.
      for (const f of r.files) await fsp.rm(f, { force: true });
      await fsp.rm(out, { recursive: true, force: true });
      await fsp.mkdir(out, { recursive: true });
      await run({ cfg, files: outs, out, onLine: (l) => { if (/^\s*\[\s*\d+%/.test(l)) log(job.id, l); } });
      const meta = JSON.parse(await fsp.readFile(path.join(out, 'metadata.json'), 'utf8'));
      const info = readOctreeInfo(meta), before = readOctreeInfo(oldMeta);
      const tol = Math.max(...(oldMeta.scale || [0.001]));
      const same = hasNormals(meta) && info.points === r.kept &&
        [0, 1, 2].every((k) => Math.abs(info.min[k] - before.min[k]) <= tol && Math.abs(info.max[k] - before.max[k]) <= tol);
      if (!same) throw new Error('the scan with normals does not match; the old one is kept.');
      // Deleted, cleaned or moved to the bin meanwhile: the folder is not this octree's any more.
      if (!reencodeTarget(job) || hasNormals(await readMeta())) { await fsp.rm(out, { recursive: true, force: true }); return; }
      await fsp.rename(dir, `${dir}.old`);
      await fsp.rename(out, dir);
      await fsp.rm(`${dir}.old`, { recursive: true, force: true });
      const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
      say('Normals: added');
      db.prepare('UPDATE scans SET point_count = ?, converted_at = ? WHERE id = ?').run(info.points, now, job.id);
    } catch (err) {
      say(`Normals: ${err.message}`);
      await fsp.rm(out, { recursive: true, force: true }).catch(() => {});
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * Clean a ready scan with a box (box, mode) or of its noise (noise: a strength): write the surviving points to a
   * LAS file, move the old octree to the trash (recoverable by hand) and convert the LAS into the new octree.
   */
  /** The project's origin (polygons are relative to it, as in the browser). */
  function projectOrigin(projectId) {
    const p = db.prepare('SELECT origin_x, origin_y, origin_z FROM projects WHERE id = ?').get(projectId);
    return p?.origin_x == null ? null : [p.origin_x, p.origin_y, p.origin_z];
  }

  /** A scan's pending deletions as plain data for the filter workers. */
  const deletionSpec = (rows) => rows.map(({ mode, shape }) => ({ mode, shape }));

  async function clean(job) {
    const { scanId, box, polygons = null, origin = null, mode, noise = null, classify = null, userId = null, deletionIds = null } = job;
    const scan = liveScan(scanId);
    if (!scan || scan.status !== 'ready') return;
    // Apply: the pending deletions it was queued with that still exist (some may have been undone since).
    const pending = deletionIds ? pendingFor(db, scanId).filter((d) => deletionIds.includes(d.id)) : null;
    if (pending && !pending.length) return;
    // Converting from here on, before the first await: a bin restore checks the status, not the queue, now.
    setStatus(scanId, 'converting');
    const dir = scanDir(cfg, scan.project_id, scanId);
    const tmp = path.join(cfg.uploadsDir, randomUUID());
    const las = path.join(tmp, 'cleaned.las');
    await fsp.mkdir(tmp, { recursive: true });
    classifyPercent = 0;
    log(scanId, classify === 'ai' ? 'Classifying: AI (street model) on the classification service'
      : classify ? 'Classifying: finding the ground' : pending ? `Cleaning: applying ${pending.length} pending deletion(s)` : noise ? `Cleaning: removing noise (${noise})` : mode === 'keep' ? 'Cleaning: keeping the points inside the box' : 'Cleaning: removing the points inside the box');
    let step = -1;
    try {
      const onProgress = (f) => {
        if (job.stopped) throw new Stopped();
        const pct = Math.floor(f * 100);
        if (classify) { classifyPercent = pct; return; }
        if (pct !== step) { step = pct; log(scanId, `[CLEANING ${pct}%]`); }
      };
      if (classify) {
        const r = await classifyWith[classify]({ dir, out: las, onProgress });
        if (r.counts) log(scanId, `Classifying: ${Object.entries(r.counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')} (of ${r.total} points)`);
        else log(scanId, `Classifying: ${r.ground} of ${r.total} points are ground`);
        await moveToTrash(db, cfg, { kind: 'scan-before-clean', projectId: scan.project_id, scanId, folder: dir, label: `${scan.name} – before classification`, userId });
        // Undoing an earlier noise cleaning would throw the classes away too, so it is no longer offered.
        db.prepare(`UPDATE scans SET classify_method = ?, classified_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
          denoise_trash_id = NULL WHERE id = ?`).run(classify, scanId);
        // The ground finder writes LAS parts (one per core); the AI classification one file.
        const parts = await Promise.all((r.files ?? [las]).map(async (f) => ({ name: path.basename(f), bytes: (await fsp.stat(f)).size, path: f })));
        const bytes = parts.reduce((s, f) => s + f.bytes, 0);
        db.prepare('UPDATE scans SET source_files = ?, source_bytes = ? WHERE id = ?').run(JSON.stringify(parts), bytes, scanId);
      } else {
        // Noise, Apply (pending deletions) or a box / polygon cleaning: on several cores, LAS parts (parallel.js).
        const r = noise ? await denoiseToLas({ dir, out: las, level: noise, onProgress })
          : await filterParts({
            dir, out: las, onProgress,
            spec: pending ? { deletions: deletionSpec(pending), origin: projectOrigin(scan.project_id) }
              : { deletions: [{ mode, shape: box ? { box } : { polygons } }], origin },
          });
        log(scanId, `Cleaning: ${r.kept} of ${r.total} points kept, ${r.total - r.kept - r.corrupt} removed`);
        if (r.corrupt) log(scanId, `Cleaning: also dropped ${r.corrupt} corrupt points outside the scan's extent`);
        if (r.kept === 0) throw new Error('The cleaning would remove every point of this scan. Delete the scan instead.');
        if (r.kept === r.total) {
          await fsp.rm(tmp, { recursive: true, force: true });
          log(scanId, 'Nothing to remove; the scan is unchanged.');
          if (noise) markDenoised(scanId, noise, null);
          if (pending) applyDone(db, scanId, pending.map((d) => d.id));
          setStatus(scanId, 'ready');
          return;
        }
        const trashId = await moveToTrash(db, cfg, { kind: 'scan-before-clean', projectId: scan.project_id, scanId, folder: dir, label: `${scan.name} – before cleaning`, userId });
        // A box cleaning after a noise cleaning: undoing the noise cleaning would undo this one too, so it is no longer offered.
        if (noise) markDenoised(scanId, noise, trashId);
        else db.prepare('UPDATE scans SET denoise_trash_id = NULL WHERE id = ?').run(scanId);
        const parts = await Promise.all(r.files.map(async (f) => ({ name: path.basename(f), bytes: (await fsp.stat(f)).size, path: f })));
        const bytes = parts.reduce((s, f) => s + f.bytes, 0);
        db.prepare('UPDATE scans SET source_files = ?, source_bytes = ? WHERE id = ?').run(JSON.stringify(parts), bytes, scanId);
        // The cleaned LAS holds the deletions now (a failed conversion retries from it).
        if (pending) applyDone(db, scanId, pending.map((d) => d.id));
      }
    } catch (err) {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
      if (err instanceof Stopped) {
        log(scanId, classify ? 'Classifying stopped; the scan is unchanged.' : 'Cleaning stopped; the scan is unchanged.');
        setStatus(scanId, 'ready');
        return;
      }
      log(scanId, `ERROR: ${err.message}`);
      // The octree is untouched until the LAS is complete, so the scan stays usable.
      setStatus(scanId, 'ready');
      emit(scanId, { type: 'clean-failed', error: err.message });
      return;
    }
    job.phase = 'converting';
    await convert(scanId);
  }

  // ---- re-encoding: an existing DEFAULT octree becomes BROTLI (about a quarter of the size), same points ----
  /** The scan a re-encode job is for, while it is still live and ready (else null). */
  const reencodeTarget = ({ id }) => {
    const s = liveScan(id);
    return s && s.status === 'ready' ? { dir: scanDir(cfg, s.project_id, id) } : null;
  };

  async function reencode(job) {
    const target = reencodeTarget(job);
    if (!target || encodingOf(target.dir) !== 'DEFAULT') return;
    const { dir } = target;
    const say = (l) => log(job.id, l);
    const oldBytes = (await fsp.stat(path.join(dir, 'octree.bin'))).size;
    // A LAS of about the octree's size plus the new octree (about a quarter of it).
    const need = 1.5 * oldBytes;
    if ((await freeBytes(cfg.uploadsDir)) < need) {
      say(`Not enough free disk space to re-encode (need ${(need / 1e9).toFixed(1)} GB).`);
      return;
    }
    say('Re-encoding to save space');
    const tmp = path.join(cfg.uploadsDir, randomUUID());
    const las = path.join(tmp, 'reencode.las');
    const out = `${dir}.new`;
    try {
      await fsp.mkdir(tmp, { recursive: true });
      const oldMeta = JSON.parse(await fsp.readFile(path.join(dir, 'metadata.json'), 'utf8'));
      const r = await filterParts({ dir, out: las, spec: {} });
      if (r.corrupt) say(`Re-encoding: dropped ${r.corrupt} corrupt points outside the cloud's extent`);
      await fsp.rm(out, { recursive: true, force: true });
      await fsp.mkdir(out, { recursive: true });
      await run({ cfg, files: r.files, out, onLine: () => {} });
      const meta = JSON.parse(await fsp.readFile(path.join(out, 'metadata.json'), 'utf8'));
      const info = readOctreeInfo(meta), before = readOctreeInfo(oldMeta);
      const tol = Math.max(...(oldMeta.scale || [0.001]));
      const same = meta.encoding === 'BROTLI' && info.points === r.kept &&
        [0, 1, 2].every((k) => Math.abs(info.min[k] - before.min[k]) <= tol && Math.abs(info.max[k] - before.max[k]) <= tol);
      if (!same) throw new Error('The re-encoded cloud does not match; the old one is kept.');
      // Deleted, cleaned or moved to the bin meanwhile: the folder is not this octree's any more.
      if (!reencodeTarget(job) || encodingOf(dir) !== 'DEFAULT') { await fsp.rm(out, { recursive: true, force: true }); return; }
      await fsp.rename(dir, `${dir}.old`);
      await fsp.rename(out, dir);
      await fsp.rm(`${dir}.old`, { recursive: true, force: true });
      const newBytes = (await fsp.stat(path.join(dir, 'octree.bin'))).size;
      const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
      say(`Re-encoded: ${Math.round(oldBytes / 1e6)} MB → ${Math.round(newBytes / 1e6)} MB`);
      db.prepare('UPDATE scans SET point_count = ?, converted_at = ? WHERE id = ?').run(info.points, now, job.id);
      emit(job.id, { type: 'status', status: 'ready', error: null });
    } catch (err) {
      say(`ERROR: ${err.message}`);
      await fsp.rm(out, { recursive: true, force: true }).catch(() => {});
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** After a stop in the middle of a re-encode: put the old octree back in place, drop half-made new ones. */
  function repairReencodes() {
    const dirs = db.prepare('SELECT id, project_id FROM scans').all().map((s) => scanDir(cfg, s.project_id, s.id));
    for (const dir of dirs) {
      if (fs.existsSync(`${dir}.new`)) fs.rmSync(`${dir}.new`, { recursive: true, force: true });
      if (!fs.existsSync(`${dir}.old`)) continue;
      if (fs.existsSync(dir)) fs.rmSync(`${dir}.old`, { recursive: true, force: true });
      else fs.renameSync(`${dir}.old`, dir);
    }
  }

  /** A preview sweep of one scan; the result goes to the project's noise-preview folder. */
  async function preview(job) {
    const scan = liveScan(job.previewScanId);
    if (!scan || scan.status !== 'ready') return;
    sweepPercent = 0;
    const dir = previewDir(cfg, scan.project_id);
    try {
      const r = await sweep({ dir: scanDir(cfg, scan.project_id, scan.id), onProgress: (f) => {
        if (job.stopped) throw new Stopped();
        sweepPercent = Math.floor(f * 100);
      } });
      await fsp.mkdir(dir, { recursive: true });
      for (const [level, xy] of Object.entries(r.marks)) {
        await fsp.writeFile(path.join(dir, `${scan.id}-${level}.bin`), Buffer.from(xy.buffer, xy.byteOffset, xy.byteLength));
      }
      await fsp.writeFile(path.join(dir, `${scan.id}.json`), JSON.stringify({ key: previewKey(scan), total: r.total, removed: r.removed }));
    } catch (err) {
      if (!(err instanceof Stopped)) log(scan.id, `Noise preview failed: ${err.message}`);
    }
  }

  /** A new upload is converted: cleaned right away when its project cleans new uploads automatically. */
  function autoClean(scanId) {
    const s = db.prepare(`SELECT s.status, s.denoised_at, s.project_id, p.auto_denoise FROM scans s
        JOIN projects p ON p.id = s.project_id WHERE s.id = ?`).get(scanId);
    if (s && s.status === 'ready' && !s.denoised_at && s.auto_denoise) addToRun(s.project_id, [scanId], s.auto_denoise, null);
  }

  function addToRun(projectId, scanIds, noise, userId) {
    const run = runs.get(projectId) ?? new Set();
    for (const id of scanIds) {
      run.add(id);
      if (!queue.some((j) => j.scanId === id)) queue.push({ type: 'clean', scanId: id, projectId, noise, userId });
    }
    runs.set(projectId, run);
  }

  /**
   * After a restart: folders in uploads that no scan's source files point to are what an interrupted job left (a
   * half-written cleaned.las, a reconversion's LAS); nothing is running yet, so they go.
   */
  function removeLeftovers() {
    const needed = new Set();
    for (const r of db.prepare('SELECT source_files FROM scans').all()) {
      try { for (const f of JSON.parse(r.source_files || '[]')) if (f.path) needed.add(path.resolve(path.dirname(f.path))); } catch { /* not JSON */ }
    }
    let names = [];
    try { names = fs.readdirSync(cfg.uploadsDir); } catch { return; }
    for (const n of names) {
      const d = path.resolve(cfg.uploadsDir, n);
      if (needed.has(d)) continue;
      try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* try again next start */ }
    }
  }

  async function pump() {
    if (busy) return;
    busy = true;
    try {
      while (queue.length) {
        // Uploads and cleanings go before the background re-encodes and normals.
        const i = queue.findIndex((j) => j.type !== 'reencode' && j.type !== 'normals');
        const job = queue.splice(i >= 0 ? i : 0, 1)[0];
        current = job;
        await (job.type === 'clean' ? clean(job) : job.type === 'reencode' ? reencode(job) : job.type === 'normals' ? normalsFor(job) : job.type === 'preview' ? preview(job) : job.type === 'flip' ? flipScan(job) : convert(job.scanId));
        if (job.type === 'convert') autoClean(job.scanId);
      }
    } finally {
      busy = false;
      current = null;
    }
  }

  /** Where a scan's classification is: { phase: 'waiting' | 'classifying' | 'converting', percent } or null. */
  function classifyState(scanId) {
    if (queue.some((j) => j.scanId === scanId && j.classify)) return { phase: 'waiting', percent: 0 };
    if (!current || current.scanId !== scanId || !current.classify) return null;
    if (current.phase !== 'converting') return { phase: 'classifying', percent: classifyPercent };
    const lines = logs.get(scanId) || [];
    const start = lines.findLastIndex((l) => l.startsWith('Classifying: '));
    let percent = 0;
    for (const l of lines.slice(start + 1)) { const m = /^\[(\d+)%,/.exec(l); if (m) percent = Number(m[1]); }
    return { phase: 'converting', percent };
  }

  /**
   * Where a ready scan's background normals are: { phase: 'waiting' | 'export' | 'normals' | 'rebuild', percent }
   * or null (none queued or running for it).
   */
  function normalsState(scanId) {
    if (current?.type === 'normals' && current.id === scanId) {
      const lines = logs.get(scanId) || [];
      const start = lines.findLastIndex((l) => l.startsWith('Normals: adding them'));
      let state = { phase: 'export', percent: 0 };
      for (const l of lines.slice(start + 1)) {
        const m = /^\[(EXPORT|NORMALS) (\d+)%\]/.exec(l) || /^\s*\[\s*(\d+)%,/.exec(l);
        if (!m) continue;
        state = m.length === 3 ? { phase: m[1] === 'EXPORT' ? 'export' : 'normals', percent: Number(m[2]) } : { phase: 'rebuild', percent: Number(m[1]) };
      }
      return state;
    }
    return queue.some((j) => j.type === 'normals' && j.id === scanId) ? { phase: 'waiting', percent: 0 } : null;
  }

  /** Where a scan's noise cleaning is: { phase: 'waiting' | 'filtering' | 'converting', percent } or null. */
  function denoiseState(scanId) {
    if (queue.some((j) => j.scanId === scanId && j.noise)) return { phase: 'waiting', percent: 0 };
    if (!current || current.scanId !== scanId || !current.noise) return null;
    const lines = logs.get(scanId) || [];
    const start = lines.findLastIndex((l) => l.startsWith('Cleaning: removing noise'));
    const phase = current.phase === 'converting' ? 'converting' : 'filtering';
    let percent = 0;
    for (const l of lines.slice(start + 1)) {
      const m = phase === 'filtering' ? /^\[CLEANING (\d+)%\]/.exec(l) : /^\[(\d+)%,/.exec(l);
      if (m) percent = Number(m[1]);
    }
    return { phase, percent };
  }

  return {
    enqueue(scanId) {
      if (!queue.some((j) => j.scanId === scanId)) queue.push({ type: 'convert', scanId });
      return pump();
    },
    /** Queue a box or polygon cleaning (mode 'keep' or 'remove') of a ready scan; polygons: { polygons, origin }. */
    /** Queue Apply: rebuild a ready scan once with these pending deletions (ids read now; later ones stay pending). */
    enqueueApply(scanId, deletionIds, userId = null) {
      if (!queue.some((j) => j.scanId === scanId)) queue.push({ type: 'clean', scanId, deletionIds, userId });
      return pump();
    },
    enqueueClean(scanId, box, mode, userId = null, poly = null) {
      if (!queue.some((j) => j.scanId === scanId)) queue.push({ type: 'clean', scanId, box, mode, userId, ...(poly ?? {}) });
      return pump();
    },
    /** Queue a noise cleaning (strength from NOISE_LEVELS) of a ready scan. */
    enqueueDenoise(scanId, noise, userId = null) {
      if (!queue.some((j) => j.scanId === scanId)) queue.push({ type: 'clean', scanId, noise, userId });
      return pump();
    },
    /** Clean these scans of a project of their noise, one after another (start page); progress via runProgress. */
    enqueueDenoiseRun(projectId, scanIds, noise, userId = null) {
      addToRun(projectId, scanIds, noise, userId);
      return pump();
    },
    /** Sweep these scans for a noise preview, one after another; progress via previewProgress. */
    enqueuePreview(projectId, scanIds) {
      const run = previews.get(projectId) ?? new Set();
      for (const id of scanIds) {
        run.add(id);
        if (!queue.some((j) => j.previewScanId === id)) queue.push({ type: 'preview', previewScanId: id, projectId });
      }
      previews.set(projectId, run);
      return pump();
    },
    /** Where a scan's preview sweep is: { phase: 'waiting' | 'sweeping', percent } or null. */
    previewState(scanId) {
      if (current?.previewScanId === scanId) return { phase: 'sweeping', percent: sweepPercent };
      return queue.some((j) => j.previewScanId === scanId) ? { phase: 'waiting', percent: 0 } : null;
    },
    /** The project's running preview: { percent, done, total }, or null. */
    previewProgress(projectId) {
      const run = previews.get(projectId);
      if (!run) return null;
      let sum = 0, done = 0;
      for (const id of run) {
        if (current?.previewScanId === id) sum += sweepPercent;
        else if (!queue.some((j) => j.previewScanId === id)) { sum += 100; done++; }
      }
      if (done === run.size) { previews.delete(projectId); return null; }
      return { percent: Math.floor(sum / run.size), done, total: run.size };
    },
    /**
     * Stop the project's noise cleaning and preview: waiting scans are dropped, a scan being filtered or swept stops
     * unchanged; a scan already being rebuilt finishes (its old octree is in the bin by then).
     * Returns { dropped, stopped, finishing }.
     */
    stopDenoise(projectId) {
      const mine = (j) => j.projectId === projectId && ((j.type === 'clean' && j.noise) || j.type === 'preview');
      const before = queue.length;
      for (let i = queue.length - 1; i >= 0; i--) if (mine(queue[i])) queue.splice(i, 1);
      const dropped = before - queue.length;
      let stopped = 0, finishing = 0;
      if (current && mine(current)) {
        if (current.type === 'clean' && denoiseState(current.scanId)?.phase === 'converting') finishing = 1;
        else { current.stopped = true; stopped = 1; }
      }
      previews.delete(projectId);
      if (finishing) runs.set(projectId, new Set([current.scanId])); else runs.delete(projectId);
      return { dropped, stopped, finishing };
    },
    denoiseState,
    classifyState,
    normalsState,
    flipPositive,
    /** Classify scans (method: 'ground'); each is rebuilt, the version before goes to the bin. */
    /**
     * Stop the project's classification: the waiting scans are dropped; the scan in progress finishes, so its work is
     * not lost. { dropped, finishing }.
     */
    stopClassify(projectId) {
      const mine = (j) => j.projectId === projectId && j.type === 'clean' && j.classify;
      const before = queue.length;
      for (let i = queue.length - 1; i >= 0; i--) if (mine(queue[i])) queue.splice(i, 1);
      return { dropped: before - queue.length, finishing: current && mine(current) ? 1 : 0 };
    },
    enqueueClassify(scanIds, method, userId = null) {
      for (const id of scanIds) {
        const scan = liveScan(id);
        if (scan && !queue.some((j) => j.scanId === id)) queue.push({ type: 'clean', scanId: id, projectId: scan.project_id, classify: method, userId });
      }
      return pump();
    },
    /** The project's running noise cleaning: { percent, done, total } over its scans (filtering 60 %, converting
     *  40 % of each), or null when none runs. */
    runProgress(projectId) {
      const run = runs.get(projectId);
      if (!run) return null;
      let sum = 0, done = 0;
      for (const id of run) {
        const s = denoiseState(id);
        if (!s) { sum += 100; done++; } else if (s.phase === 'filtering') sum += 0.6 * s.percent;
        else if (s.phase === 'converting') sum += 60 + 0.4 * s.percent;
      }
      if (done === run.size) { runs.delete(projectId); return null; }
      return { percent: Math.floor(sum / run.size), done, total: run.size };
    },
    isQueued: (scanId) => queue.some((j) => j.scanId === scanId),
    /** Queue the re-encoding of a scan's DEFAULT octree ({ kind: 'scan', id }) to BROTLI. */
    enqueueReencode({ kind, id }) {
      if (!queue.some((j) => j.type === 'reencode' && j.kind === kind && j.id === id)) queue.push({ type: 'reencode', kind, id });
      return pump();
    },
    /**
     * After a restart: an interrupted re-encode is repaired, scans that were queued or converting are converted
     * again, and DEFAULT octrees are queued for re-encoding.
     */
    resume() {
      repairReencodes();
      // Projects from before positive S-JTSK was turned: their drawing and photos now, their octrees as 'flip' jobs.
      const turnedProjects = flipPositiveProjects(db);
      if (turnedProjects.length) console.log(`Coordinates: project(s) ${turnedProjects.join(', ')} turned from positive S-JTSK to negative`);
      const photos = flipPhotoIndexes(cfg.projectsDir).catch((e) => console.error(`Coordinates: photo indexes: ${e.message}`));
      removeLeftovers();
      removeAreaClouds(cfg);
      const rows = db.prepare(`SELECT s.id FROM scans s JOIN projects p ON p.id = s.project_id
          WHERE s.status IN ('queued', 'converting') AND s.deleted_at IS NULL AND p.deleted_at IS NULL ORDER BY s.id`).all();
      for (const r of rows) queue.push({ type: 'convert', scanId: r.id });
      queueFlips();
      // Octrees from before Brotli: re-encoded once, in the background, after everything else.
      const ready = db.prepare(`SELECT s.id, s.project_id FROM scans s JOIN projects p ON p.id = s.project_id
          WHERE s.status = 'ready' AND s.deleted_at IS NULL AND p.deleted_at IS NULL ORDER BY s.id`).all()
        .map((r) => ({ kind: 'scan', id: r.id, dir: scanDir(cfg, r.project_id, r.id) }));
      for (const r of ready) if (encodingOf(r.dir) === 'DEFAULT') queue.push({ type: 'reencode', kind: r.kind, id: r.id });
      const first = pump();
      // Scans from before normals get them once, in the background, one at a time (when the server can make them).
      const later = canNormals().then((ok) => {
        if (ok && cfg.normalsBackfill !== false) for (const r of ready) queue.push({ type: 'normals', kind: r.kind, id: r.id });
        return pump();
      });
      return Promise.all([first, later, photos]);
    },
    log: (scanId) => logs.get(scanId) || [],
    get busy() { return busy; },
  };
}

/** A command run at low CPU (nice) and disk (ionice, best-effort, lowest) priority where those tools exist. */
export function lowPriority(cmd, args, has = (tool) => fs.existsSync(`/usr/bin/${tool}`)) {
  const pre = [...(has('nice') ? ['-n', '10'] : []), ...(has('ionice') ? ['ionice', '-c2', '-n7'] : [])];
  if (!has('nice')) return has('ionice') ? ['ionice', ['-c2', '-n7', cmd, ...args]] : [cmd, args];
  return ['nice', [...pre, cmd, ...args]];
}

/** PotreeConverter's arguments: Brotli-compressed nodes (about a quarter of the DEFAULT size; octree.js reads both). */
export function converterArgs(files, out) {
  return [...files, '-o', out, '--encoding', 'BROTLI'];
}

export function runPotreeConverter({ cfg, files, out, onLine }) {
  return new Promise((resolve, reject) => {
    const dir = path.dirname(cfg.potreeConverter);
    // The live server shares the disk: conversions give way to it.
    const [cmd, args] = lowPriority(cfg.potreeConverter, converterArgs(files, out));
    const child = spawn(cmd, args, {
      env: { ...process.env, LD_LIBRARY_PATH: dir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let tail = '';
    const onData = (chunk) => {
      const text = tail + chunk.toString('utf8');
      const lines = text.split(/\r?\n/);
      tail = lines.pop();
      for (const l of lines) if (l.trim()) onLine(l);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) => reject(new Error(`PotreeConverter could not start: ${err.message}`)));
    child.on('close', (code, signal) => {
      if (tail.trim()) onLine(tail);
      if (code === 0) resolve();
      else reject(new Error(converterFailure(code, signal)));
    });
  });
}

/** A readable reason for a failed PotreeConverter run. */
export function converterFailure(code, signal) {
  if (signal === 'SIGKILL') {
    return 'PotreeConverter was stopped by the system, most likely because the server ran out of memory. ' +
      'Give the server more RAM or swap space, then press Retry.';
  }
  if (signal) return `PotreeConverter was stopped (${signal}). Press Retry to convert again.`;
  return `PotreeConverter stopped with exit code ${code}. See the conversion log for details.`;
}

/**
 * The live message for a converter event (sent to masters). `type` must come last: the event has its own
 * `type` ('status', 'log', 'clean-failed') which would otherwise overwrite the message type.
 */
export function converterMessage(ev, projectId) {
  const { type, ...rest } = ev;
  if (ev.areaId != null) return { ...rest, projectId, type: 'area-changed' };
  if (type === 'status') return { ...rest, projectId, type: 'scan-status' };
  if (type === 'clean-failed') return { ...rest, projectId, type: 'scan-clean-failed' };
  return { ...rest, projectId, type: 'scan-log' };
}
