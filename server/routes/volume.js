// Volume, Area and Contours. Volume and Area (temporary measurements): POST /api/projects/:id/quantity { outline, scanIds, classes } answers
// with the volume above / below a base plane through the outline, the area and the surface area, over the scans
// shown (their visible classes, without points pending deletion). Anyone who sees the project; nothing is stored.
// One calculation at a time (a pass over the scans' points under the outline), in a worker thread.
import express from 'express';
import { Worker } from 'node:worker_threads';
import { validatePolygon } from '../lib/areas.js';
import { scanDir } from '../lib/convert.js';
import { pendingFor } from '../lib/deletions.js';
import { fail, needUser, wrap } from '../lib/http.js';

const MAX_CORNERS = 500;

function runWorker(data) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../lib/volumeworker.js', import.meta.url), { workerData: data });
    w.once('message', (m) => (m.error ? reject(Object.assign(new Error(m.error), { status: 400 })) : resolve(m.result)));
    w.once('error', reject);
    w.once('exit', (code) => { if (code) reject(new Error('The calculation stopped.')); });
  });
}

export function volumeRouter({ cfg, db, access }) {
  const r = express.Router();
  let queue = Promise.resolve();

  /** The checked request: outline, classes and the ready scans of this project that reach under the outline. */
  const parse = (req) => {
    needUser(req);
    const p = access.visibleProject(req, req.params.id);
    const b = req.body ?? {};
    let corners;
    try { corners = validatePolygon(b.outline, { maxCorners: MAX_CORNERS }); } catch (e) { fail(400, e.message); }
    if (!b.outline.every((q) => Number.isFinite(q[2]) && Math.abs(q[2]) < 1e5)) fail(400, 'Outline corners need a height.');
    // The heights of the clicked corners (validatePolygon drops a repeated last corner).
    const outline = corners.map((c) => [c[0], c[1], b.outline.find((q) => q[0] === c[0] && q[1] === c[1])[2]]);
    let classes = null;
    if (b.classes != null) {
      if (!Array.isArray(b.classes) || b.classes.some((c) => !Number.isInteger(c) || c < 0 || c > 31)) fail(400, 'Classes must be LAS class numbers.');
      classes = b.classes;
    }
    if (!Array.isArray(b.scanIds)) fail(400, 'Choose the scans.');
    const ready = db.prepare(`SELECT * FROM scans WHERE project_id = ? AND status = 'ready' AND deleted_at IS NULL AND min_x IS NOT NULL ORDER BY id`).all(p.id);
    const want = new Set(b.scanIds.map(Number));
    const chosen = ready.filter((s) => want.has(s.id));
    if (chosen.length !== want.size) fail(400, 'A chosen scan is not ready or not in this project.');
    const xs = outline.map((q) => q[0]), ys = outline.map((q) => q[1]);
    const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    const scans = chosen.filter((s) => s.max_x >= box.x0 && s.min_x <= box.x1 && s.max_y >= box.y0 && s.min_y <= box.y1);
    return { p, b, outline, classes, scans };
  };

  /** One calculation at a time, in a worker thread. */
  const run = async ({ p, outline, classes, scans }, extra) => {
    const job = queue.then(() => runWorker({
      dirs: scans.map((s) => scanDir(cfg, p.id, s.id)),
      pending: scans.map((s) => pendingFor(db, s.id)),
      origin: p.origin_x == null ? null : [p.origin_x, p.origin_y, p.origin_z],
      classes, outline, ...extra,
    }));
    queue = job.catch(() => {});
    try { return await job; } catch (e) { fail(e.status ?? 500, e.message); }
  };

  r.post('/projects/:id/quantity', wrap(async (req, res) => {
    const q = parse(req);
    if (!q.scans.length) { res.json({ points: 0 }); return; }
    res.json(await run(q, { task: 'quantity' }));
  }));

  // Contours every `interval` metres over the ground under the outline (lines to add to the drawing).
  r.post('/projects/:id/contours', wrap(async (req, res) => {
    const q = parse(req);
    const interval = Number(q.b.interval);
    if (!(Number.isFinite(interval) && interval >= 0.01 && interval <= 100)) fail(400, 'The contour interval must be 0.01 to 100 m.');
    if (!q.scans.length) { res.json({ lines: [], points: 0 }); return; }
    res.json(await run(q, { task: 'contours', interval }));
  }));
  return r;
}
