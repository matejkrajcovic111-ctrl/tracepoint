// Conversion queue: one PotreeConverter run at a time. Each scan becomes a Potree 2 octree (BROTLI encoding) in
// <projectsDir>/<projectId>/scans/<scanId>/. Progress lines and status changes go to listeners
// (the WebSocket hub sends them to the master's browser).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { extentTouches } from './areas.js';
import { applyDone, pendingFor } from './deletions.js';
import { denoiseOctreeParallel, filterOctreeParallel } from './parallel.js';
import { classifyGroundToLas } from './ground.js';
import { classifyAiToLas } from './aiclassify.js';
import { noiseSweep } from './noisepreview.js';
import { moveToTrash } from './trash.js';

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

export function areaDir(cfg, projectId, areaId) {
  return path.join(cfg.projectsDir, String(projectId), 'areas', String(areaId));
}

/** Built areas whose polygon a scan's extent touches get "needs rebuilding". Returns their ids. */
export function markAreasStale(db, projectId, min, max) {
  if (!min || !max || min.some((v) => v == null)) return [];
  const ids = db.prepare(`SELECT id, polygon FROM areas WHERE project_id = ? AND status IN ('ready', 'failed')`).all(projectId)
    .filter((a) => extentTouches(JSON.parse(a.polygon), min, max)).map((a) => a.id);
  for (const id of ids) db.prepare('UPDATE areas SET needs_rebuild = 1 WHERE id = ?').run(id);
  return ids;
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

export function createConverter({ cfg, db, onEvent = () => {}, run = runPotreeConverter, denoiseToLas = denoiseOctreeParallel, classifiers = null, sweep = noiseSweep, filterParts = filterOctreeParallel, freeBytes = freeDiskBytes }) {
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

  const emit = (scanId, event) => onEvent({ scanId, ...event });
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
    try {
      await run({ cfg, files, out, onLine: (l) => log(scanId, l) });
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
      for (const areaId of markAreasStale(db, scan.project_id, info.min, info.max)) onEvent({ areaId, type: 'area-status' });
    } catch (err) {
      log(scanId, `ERROR: ${err.message}`);
      // A half-written octree can be gigabytes; the upload stays, so Retry starts clean.
      await fsp.rm(out, { recursive: true, force: true }).catch(() => {});
      setStatus(scanId, 'failed', { error: err.message });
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
        const bytes = (await fsp.stat(las)).size;
        db.prepare('UPDATE scans SET source_files = ?, source_bytes = ? WHERE id = ?')
          .run(JSON.stringify([{ name: 'classified.las', bytes, path: las }]), bytes, scanId);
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

  // ---- work areas: the points of every overlapping scan inside the polygon, converted into the area's octree ----
  const areaLog = (areaId, line) => onEvent({ areaId, type: 'area-log', line });
  /** The latest progress of the area being built (for a page opened meanwhile). */
  const areaProgress = new Map();
  /**
   * One overall percentage for an area build: cutting the scans 0–40 %, PotreeConverter 40–100 %. Never goes back;
   * read speed (bytes/s) while cutting; time left from the pace so far. Sent live at most twice a second.
   */
  const areaTracker = (areaId) => {
    const started = Date.now();
    let lastSent = 0, lastPct = 0, lastStage = null, rate = null;
    const samples = [];
    return (stage, percent, detail = null, bytes = null) => {
      const now = Date.now();
      lastPct = Math.max(lastPct, Math.min(100, percent));
      if (bytes != null) {
        samples.push([now, bytes]);
        while (samples.length > 2 && now - samples[0][0] > 5000) samples.shift();
        if (now - samples[0][0] >= 250) rate = ((bytes - samples[0][1]) * 1000) / (now - samples[0][0]);
      }
      const elapsed = (now - started) / 1000;
      const p = {
        stage, percent: Math.round(lastPct * 10) / 10, detail, rate: stage === 'cutting' ? rate : null,
        elapsed: Math.round(elapsed), eta: lastPct >= 2 && lastPct < 100 ? Math.round((elapsed * (100 - lastPct)) / lastPct) : null,
      };
      areaProgress.set(areaId, p);
      if (lastPct === 100 || stage !== lastStage || now - lastSent >= 500) {
        lastSent = now; lastStage = stage;
        onEvent({ areaId, type: 'area-log', progress: p });
      }
    };
  };
  const setAreaStatus = (areaId, status, error = null) => {
    db.prepare('UPDATE areas SET status = ?, error = ? WHERE id = ?').run(status, error, areaId);
    onEvent({ areaId, type: 'area-status' });
  };

  async function buildArea(areaId) {
    const a = db.prepare('SELECT a.* FROM areas a JOIN projects p ON p.id = a.project_id WHERE a.id = ? AND p.deleted_at IS NULL').get(areaId);
    if (!a) return;
    const poly = JSON.parse(a.polygon);
    db.prepare('UPDATE areas SET needs_rebuild = 0 WHERE id = ?').run(areaId);
    setAreaStatus(areaId, 'building');
    const tmp = path.join(cfg.uploadsDir, randomUUID());
    const out = areaDir(cfg, a.project_id, areaId);
    await fsp.mkdir(tmp, { recursive: true });
    try {
      const scans = db.prepare(`SELECT * FROM scans WHERE project_id = ? AND status = 'ready' AND deleted_at IS NULL ORDER BY id`).all(a.project_id)
        .filter((sc) => sc.min_x != null && extentTouches(poly, [sc.min_x, sc.min_y, sc.min_z], [sc.max_x, sc.max_y, sc.max_z]));
      // Only octree nodes whose box touches the area are read (1 cm of slack for rounding).
      const touches = (min, max) => extentTouches(poly, min.map((v) => v - 0.01), max.map((v) => v + 0.01));
      const files = [];
      const report = areaTracker(areaId);
      report('cutting', 0);
      let readBefore = 0;
      for (const [i, sc] of scans.entries()) {
        const f = path.join(tmp, `scan-${sc.id}.las`);
        let read = 0;
        // Inside the area and not pending-deleted, on several cores (LAS parts, parallel.js).
        const r = await filterParts({
          dir: scanDir(cfg, a.project_id, sc.id), out: f, touches,
          spec: { area: poly, deletions: deletionSpec(pendingFor(db, sc.id)), origin: projectOrigin(a.project_id) },
          onProgress: (v, done = 0) => { read = done; report('cutting', (40 * (i + v)) / scans.length, sc.name, readBefore + done); },
        });
        readBefore += read;
        areaLog(areaId, `${sc.name}: ${r.kept} points inside the area`);
        files.push(...r.files);
      }
      if (!files.length) throw new Error('No scan has points inside this area.');
      await fsp.rm(out, { recursive: true, force: true });
      await fsp.mkdir(out, { recursive: true });
      report('converting', 40);
      await run({
        cfg, files, out, onLine: (l) => {
          areaLog(areaId, l);
          const m = l.match(/^\s*\[\s*(\d+(?:\.\d+)?)%\s*,[^\]]*\]\s*,?\s*(?:\[([A-Z]+)\s*:)?/);
          if (m) report('converting', 40 + 0.6 * Number(m[1]), m[2]?.toLowerCase() ?? null);
        },
      });
      report('converting', 100);
      const info = readOctreeInfo(JSON.parse(await fsp.readFile(path.join(out, 'metadata.json'), 'utf8')));
      // Deleted while it was being built: nothing to keep.
      if (!db.prepare('SELECT 1 FROM areas WHERE id = ?').get(areaId)) { await fsp.rm(out, { recursive: true, force: true }); return; }
      db.prepare(`UPDATE areas SET status = 'ready', error = NULL, point_count = ?, min_z = ?, max_z = ?,
          built_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`).run(info.points, info.min[2], info.max[2], areaId);
      onEvent({ areaId, type: 'area-status' });
    } catch (err) {
      areaLog(areaId, `ERROR: ${err.message}`);
      await fsp.rm(out, { recursive: true, force: true }).catch(() => {});
      if (db.prepare('SELECT 1 FROM areas WHERE id = ?').get(areaId)) setAreaStatus(areaId, 'failed', err.message);
    } finally {
      areaProgress.delete(areaId);
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  }

  // ---- re-encoding: an existing DEFAULT octree becomes BROTLI (about a quarter of the size), same points ----
  /** The scan or area a re-encode job is for, while it is still live and ready (else null). */
  const reencodeTarget = ({ kind, id }) => {
    if (kind === 'scan') {
      const s = liveScan(id);
      return s && s.status === 'ready' ? { dir: scanDir(cfg, s.project_id, id) } : null;
    }
    const a = db.prepare(`SELECT a.* FROM areas a JOIN projects p ON p.id = a.project_id
        WHERE a.id = ? AND a.status = 'ready' AND p.deleted_at IS NULL`).get(id);
    return a ? { dir: areaDir(cfg, a.project_id, id) } : null;
  };

  async function reencode(job) {
    const target = reencodeTarget(job);
    if (!target || encodingOf(target.dir) !== 'DEFAULT') return;
    const { dir } = target;
    const say = job.kind === 'scan' ? (l) => log(job.id, l) : (l) => areaLog(job.id, l);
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
      if (job.kind === 'scan') {
        db.prepare('UPDATE scans SET point_count = ?, converted_at = ? WHERE id = ?').run(info.points, now, job.id);
        emit(job.id, { type: 'status', status: 'ready', error: null });
      } else {
        db.prepare('UPDATE areas SET point_count = ?, built_at = ? WHERE id = ?').run(info.points, now, job.id);
        onEvent({ areaId: job.id, type: 'area-status' });
      }
    } catch (err) {
      say(`ERROR: ${err.message}`);
      await fsp.rm(out, { recursive: true, force: true }).catch(() => {});
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** After a stop in the middle of a re-encode: put the old octree back in place, drop half-made new ones. */
  function repairReencodes() {
    const dirs = [
      ...db.prepare('SELECT id, project_id FROM scans').all().map((s) => scanDir(cfg, s.project_id, s.id)),
      ...db.prepare('SELECT id, project_id FROM areas').all().map((a) => areaDir(cfg, a.project_id, a.id)),
    ];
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
        // Uploads, cleanings and area builds go before the background re-encodes.
        const i = queue.findIndex((j) => j.type !== 'reencode');
        const job = queue.splice(i >= 0 ? i : 0, 1)[0];
        current = job;
        await (job.type === 'clean' ? clean(job) : job.type === 'area' ? buildArea(job.areaId)
          : job.type === 'reencode' ? reencode(job) : job.type === 'preview' ? preview(job) : convert(job.scanId));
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
    /** Queue the build of an area's cloud (the caller sets its status to queued). */
    enqueueArea(areaId) {
      if (!queue.some((j) => j.areaId === areaId)) queue.push({ type: 'area', areaId });
      return pump();
    },
    isAreaQueued: (areaId) => queue.some((j) => j.areaId === areaId),
    /** Queue the re-encoding of a DEFAULT octree ({ kind: 'scan' | 'area', id }) to BROTLI. */
    enqueueReencode({ kind, id }) {
      if (!queue.some((j) => j.type === 'reencode' && j.kind === kind && j.id === id)) queue.push({ type: 'reencode', kind, id });
      return pump();
    },
    areaProgress: (areaId) => areaProgress.get(areaId) ?? null,
    /**
     * After a restart: an interrupted re-encode is repaired, scans that were queued or converting are converted
     * again, and DEFAULT octrees are queued for re-encoding.
     */
    resume() {
      repairReencodes();
      removeLeftovers();
      const rows = db.prepare(`SELECT s.id FROM scans s JOIN projects p ON p.id = s.project_id
          WHERE s.status IN ('queued', 'converting') AND s.deleted_at IS NULL AND p.deleted_at IS NULL ORDER BY s.id`).all();
      for (const r of rows) queue.push({ type: 'convert', scanId: r.id });
      const areas = db.prepare(`SELECT a.id FROM areas a JOIN projects p ON p.id = a.project_id
          WHERE a.status IN ('queued', 'building') AND p.deleted_at IS NULL ORDER BY a.id`).all();
      for (const a of areas) queue.push({ type: 'area', areaId: a.id });
      // Octrees from before Brotli: re-encoded once, in the background, after everything else.
      const ready = [
        ...db.prepare(`SELECT s.id, s.project_id FROM scans s JOIN projects p ON p.id = s.project_id
            WHERE s.status = 'ready' AND s.deleted_at IS NULL AND p.deleted_at IS NULL ORDER BY s.id`).all()
          .map((r) => ({ kind: 'scan', id: r.id, dir: scanDir(cfg, r.project_id, r.id) })),
        ...db.prepare(`SELECT a.id, a.project_id FROM areas a JOIN projects p ON p.id = a.project_id
            WHERE a.status = 'ready' AND p.deleted_at IS NULL ORDER BY a.id`).all()
          .map((r) => ({ kind: 'area', id: r.id, dir: areaDir(cfg, r.project_id, r.id) })),
      ];
      for (const r of ready) if (encodingOf(r.dir) === 'DEFAULT') queue.push({ type: 'reencode', kind: r.kind, id: r.id });
      return pump();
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
  if (ev.areaId != null) return { ...rest, projectId, type: type === 'area-log' ? 'area-log' : 'area-changed' };
  if (type === 'status') return { ...rest, projectId, type: 'scan-status' };
  if (type === 'clean-failed') return { ...rest, projectId, type: 'scan-clean-failed' };
  return { ...rest, projectId, type: 'scan-log' };
}
