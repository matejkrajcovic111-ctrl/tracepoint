// Noise cleaning of a whole project (masters, start page → right-click a project): state, preview sweep and map,
// cleaning, stop, undo, and cleaning new uploads automatically.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { areasTouching, previewDir, previewKey, scanDir } from '../lib/convert.js';
import { NOISE_LEVELS } from '../lib/denoise.js';
import { fail, needMaster, wrap } from '../lib/http.js';
import { restoreItem } from '../lib/restore.js';
import { projectThumbnail } from '../lib/thumbnail.js';
import { trashRow } from '../lib/trash.js';

const LEVELS = Object.keys(NOISE_LEVELS);

export function noiseRouter({ cfg, db, converter, live, access, scanEvent = () => {} }) {
  const r = express.Router();
  const scansOf = (projectId) => db.prepare('SELECT * FROM scans WHERE project_id = ? AND deleted_at IS NULL ORDER BY id').all(projectId);
  const ready = (projectId) => scansOf(projectId).filter((s) => s.status === 'ready');
  const master = (req) => { needMaster(req); return access.visibleProject(req, req.params.id); };

  /** The scan's preview, if it still matches the scan: { total, removed }. */
  const previewOf = (s) => {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(previewDir(cfg, s.project_id), `${s.id}.json`), 'utf8'));
      return p.key === previewKey(s) ? { total: p.total, removed: p.removed } : null;
    } catch { return null; }
  };
  /** The cleaning can be undone: its bin item (the octree from before) is still there. */
  const canUndo = (s) => !!(s.denoise_trash_id && trashRow(db, s.denoise_trash_id)?.scan_id === s.id);

  r.get('/projects/:id/denoise', wrap((req, res) => {
    const p = master(req);
    const scans = scansOf(p.id);
    const previews = scans.map((s) => (s.status === 'ready' ? previewOf(s) : null));
    const withPreview = previews.filter(Boolean);
    const readyCount = scans.filter((s) => s.status === 'ready').length;
    res.json({
      scans: scans.map((s, i) => ({
        id: s.id, name: s.name, status: s.status, pointCount: s.point_count,
        denoiseLevel: s.denoise_level, denoisedAt: s.denoised_at, canUndo: canUndo(s),
        state: converter.denoiseState(s.id), preview: previews[i], previewState: converter.previewState(s.id),
      })),
      notCleaned: scans.filter((s) => s.status === 'ready' && !s.denoised_at).length,
      running: converter.runProgress(p.id),
      auto: p.auto_denoise ?? null,
      preview: {
        running: converter.previewProgress(p.id),
        // Every ready scan swept in its current state.
        done: readyCount > 0 && withPreview.length === readyCount,
        total: withPreview.reduce((n, x) => n + x.total, 0),
        removed: Object.fromEntries(LEVELS.map((l) => [l, withPreview.reduce((n, x) => n + (x.removed[l] ?? 0), 0)])),
      },
    });
  }));

  // Sweep every ready scan that has no current preview (or all of them with { again: true }).
  r.post('/projects/:id/denoise/preview', wrap((req, res) => {
    const p = master(req);
    const picked = ready(p.id).filter((s) => req.body?.again === true || !previewOf(s));
    if (!picked.length) fail(409, 'The preview is up to date.');
    converter.enqueuePreview(p.id, picked.map((s) => s.id));
    res.status(202).json({ scanIds: picked.map((s) => s.id) });
  }));

  // A top view of the project with the points the strength would remove in red.
  const maps = new Map(); // `${projectId}:${level}` -> { key, png }
  r.get('/projects/:id/denoise/preview.png', wrap(async (req, res) => {
    const p = master(req);
    const level = req.query.level;
    if (!LEVELS.includes(level)) fail(400, 'Choose the strength: mild, medium or strong.');
    const scans = ready(p.id).filter((s) => previewOf(s));
    if (!scans.length) fail(404, 'There is no preview yet.');
    const key = scans.map(previewKey).join(',') + scans.map((s) => s.id).join(',');
    let hit = maps.get(`${p.id}:${level}`);
    if (!hit || hit.key !== key) {
      const marks = [];
      for (const s of scans) {
        const buf = await fsp.readFile(path.join(previewDir(cfg, p.id), `${s.id}-${level}.bin`)).catch(() => null);
        if (buf) marks.push(new Float64Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
      }
      const png = await projectThumbnail(scans.map((s) => scanDir(cfg, p.id, s.id)), { maxW: 1000, maxH: 620, maxPoints: 800_000, marks });
      hit = { key, png };
      maps.set(`${p.id}:${level}`, hit);
    }
    res.set('Content-Type', 'image/png').set('Cache-Control', 'no-store').send(hit.png);
  }));

  // { level, scope: 'new' (scans not cleaned since upload) | 'all' | 'chosen' (with scanIds) }; busy scans are left
  // for later.
  r.post('/projects/:id/denoise', wrap((req, res) => {
    const p = master(req);
    const { level, scope, scanIds } = req.body || {};
    if (!LEVELS.includes(level)) fail(400, 'Choose the strength: mild, medium or strong.');
    if (scope !== 'new' && scope !== 'all' && scope !== 'chosen') fail(400, 'Choose which scans: new or all.');
    let want = null;
    if (scope === 'chosen') {
      if (!Array.isArray(scanIds) || !scanIds.length || !scanIds.every(Number.isInteger)) fail(400, 'Choose the scans as a list.');
      const mine = new Set(scansOf(p.id).map((s) => s.id));
      if (!scanIds.every((id) => mine.has(id))) fail(400, 'A chosen scan is not in this project.');
      want = new Set(scanIds);
    }
    const picked = ready(p.id).filter((s) => (want ? want.has(s.id) : scope === 'all' || !s.denoised_at) && !converter.isQueued(s.id));
    if (!picked.length) fail(409, scope === 'new' ? 'Every scan is already cleaned.' : 'No scan is ready to clean.');
    converter.enqueueDenoiseRun(p.id, picked.map((s) => s.id), level, req.user.id);
    res.status(202).json({ scanIds: picked.map((s) => s.id) });
  }));

  r.post('/projects/:id/denoise/stop', wrap((req, res) => {
    const p = master(req);
    const s = converter.stopDenoise(p.id);
    if (!s.dropped && !s.stopped && !s.finishing) fail(409, 'No noise cleaning or preview is running.');
    res.json(s);
  }));

  // Put every cleaned scan back as it was before its noise cleaning (the octree from the bin).
  r.post('/projects/:id/denoise/undo', wrap(async (req, res) => {
    const p = master(req);
    const cleaned = scansOf(p.id).filter((s) => s.denoised_at);
    if (!cleaned.length) fail(409, 'No scan of this project is cleaned.');
    const undone = [], skipped = [];
    for (const s of cleaned) {
      if (s.status !== 'ready' || converter.isQueued(s.id)) { skipped.push({ id: s.id, name: s.name, reason: 'busy' }); continue; }
      if (s.denoise_trash_id && !canUndo(s)) { skipped.push({ id: s.id, name: s.name, reason: 'gone' }); continue; }
      if (s.denoise_trash_id) {
        try {
          await restoreItem(db, cfg, converter, s.denoise_trash_id);
        } catch (e) { skipped.push({ id: s.id, name: s.name, reason: e.message }); continue; }
      }
      db.prepare('UPDATE scans SET denoise_level = NULL, denoised_at = NULL, denoise_trash_id = NULL WHERE id = ?').run(s.id);
      const row = db.prepare('SELECT * FROM scans WHERE id = ?').get(s.id);
      // The workers of the areas it touches reload it.
      for (const areaId of areasTouching(db, p.id, [row.min_x, row.min_y, row.min_z], [row.max_x, row.max_y, row.max_z])) {
        const workerId = access.areaRow(areaId)?.worker_id;
        live?.send((u) => u.role === 'master' || u.id === workerId, { type: 'area-changed', projectId: p.id, areaId });
      }
      scanEvent(row);
      undone.push(s.id);
    }
    live?.send((u) => u.role === 'master', { type: 'trash-changed' });
    if (!undone.length) fail(409, 'Nothing could be undone: the scans are busy or their earlier state has left the bin.');
    res.json({ undone, skipped });
  }));

  // { level: 'mild' | 'medium' | 'strong' | null }: clean new uploads automatically with that strength, or not.
  r.put('/projects/:id/denoise/auto', wrap((req, res) => {
    const p = master(req);
    const level = req.body?.level ?? null;
    if (level !== null && !LEVELS.includes(level)) fail(400, 'Choose the strength: mild, medium or strong.');
    db.prepare('UPDATE projects SET auto_denoise = ? WHERE id = ?').run(level, p.id);
    live?.send((u) => u.role === 'master', { type: 'projects-changed' });
    res.json({ auto: level });
  }));

  // { scanIds: [...] }: exactly these scans of the project are shown densified (the rest not).
  r.put('/projects/:id/densify', wrap((req, res) => {
    const p = master(req);
    const ids = req.body?.scanIds;
    if (!Array.isArray(ids) || !ids.every(Number.isInteger)) fail(400, 'Choose the scans as a list.');
    const mine = new Set(scansOf(p.id).map((s) => s.id));
    if (!ids.every((id) => mine.has(id))) fail(400, 'A chosen scan is not in this project.');
    const want = new Set(ids);
    for (const s of scansOf(p.id)) {
      if (!!s.densify === want.has(s.id)) continue;
      db.prepare('UPDATE scans SET densify = ? WHERE id = ?').run(want.has(s.id) ? 1 : 0, s.id);
      scanEvent(db.prepare('SELECT * FROM scans WHERE id = ?').get(s.id));
    }
    live?.send(() => true, { type: 'projects-changed' });
    res.json({ scanIds: [...want] });
  }));

  return r;
}
