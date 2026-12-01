// Point cloud export (LAS / LAZ): POST /api/projects/:id/points-export starts a job, GET /api/points-exports/:id
// follows it, GET …/file downloads it. Masters export whole scans (one or merged), the inside of the clipping box or
// of a work area; workers the inside of their own work area. Full resolution, national-grid coordinates.
import express from 'express';
import { extentTouches, insideTester } from '../lib/areas.js';
import { boxContains, validateBox } from '../lib/clean.js';
import { scanDir } from '../lib/convert.js';
import { deletionsKeep, pendingFor } from '../lib/deletions.js';
import { fail, needUser, wrap } from '../lib/http.js';

const FORMATS = ['las', 'laz'];
const SOURCES = ['scans', 'area', 'box'];

/** A scan's pending deletions as a keep test (null: none). */
function pendingKeeps(db, scanId, p) {
  const pending = pendingFor(db, scanId);
  return pending.length ? deletionsKeep(pending, p.origin_x == null ? null : [p.origin_x, p.origin_y, p.origin_z]) : null;
}

/** The axis-aligned extent of a (turned) box. */
function boxExtent(box) {
  const c = Math.abs(Math.cos(box.yaw)), s = Math.abs(Math.sin(box.yaw));
  const hx = (c * box.size[0] + s * box.size[1]) / 2, hy = (s * box.size[0] + c * box.size[1]) / 2, hz = box.size[2] / 2;
  return { min: [box.center[0] - hx, box.center[1] - hy, box.center[2] - hz], max: [box.center[0] + hx, box.center[1] + hy, box.center[2] + hz] };
}
const overlaps = (a, b) => [0, 1, 2].every((k) => a.max[k] >= b.min[k] && a.min[k] <= b.max[k]);

const toJob = (j) => ({ id: j.id, name: j.name, format: j.format, state: j.state, percent: j.percent, points: j.points, size: j.size, error: j.error });

/** attachment; filename="ascii fallback"; filename*=UTF-8''… */
function disposition(name) {
  const ascii = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export function pointExportRouter({ cfg, db, access, exports }) {
  const r = express.Router();

  r.post('/projects/:id/points-export', wrap((req, res) => {
    const user = needUser(req);
    const p = access.visibleProject(req, req.params.id);
    const b = req.body ?? {};
    if (!FORMATS.includes(b.format)) fail(400, 'Choose LAS or LAZ.');
    if (!SOURCES.includes(b.source)) fail(400, 'Choose what to export: scans, a work area or the box.');
    if (user.role !== 'master' && b.source !== 'area') fail(403, 'You can export the points of your work area.');
    let classes = null;
    if (b.classes != null) {
      if (!Array.isArray(b.classes) || !b.classes.length || b.classes.some((c) => !Number.isInteger(c) || c < 0 || c > 31)) fail(400, 'Choose at least one class.');
      classes = b.classes;
    }
    const ready = db.prepare(`SELECT * FROM scans WHERE project_id = ? AND status = 'ready' AND deleted_at IS NULL AND min_x IS NOT NULL ORDER BY id`).all(p.id);
    const ext = (s) => ({ min: [s.min_x, s.min_y, s.min_z], max: [s.max_x, s.max_y, s.max_z] });
    let scans = ready, inside = null, touches = null, label;
    if (Array.isArray(b.scanIds)) {
      const want = new Set(b.scanIds.map(Number));
      scans = ready.filter((s) => want.has(s.id));
      if (scans.length !== want.size) fail(400, 'A chosen scan is not ready or not in this project.');
    } else if (b.source === 'scans') fail(400, 'Choose the scans to export.');
    if (b.source === 'area') {
      const a = access.areaRow(Number(b.areaId));
      if (!a || a.project_id !== p.id || !access.canUseArea(user, a)) fail(404, 'No such area.');
      const poly = JSON.parse(a.polygon);
      scans = scans.filter((s) => extentTouches(poly, ext(s).min, ext(s).max));
      inside = insideTester(poly);
      touches = (min, max) => extentTouches(poly, min.map((v) => v - 0.01), max.map((v) => v + 0.01));
      label = a.name;
    } else if (b.source === 'box') {
      let box;
      try { box = validateBox(b.box); } catch (e) { fail(400, e.message); }
      const be = boxExtent(box);
      scans = scans.filter((s) => overlaps(ext(s), be));
      inside = boxContains(box);
      touches = (min, max) => overlaps({ min, max }, { min: be.min.map((v) => v - 0.01), max: be.max.map((v) => v + 0.01) });
      label = 'box';
    } else {
      label = scans.length === 1 ? scans[0].name : `${scans.length} scans`;
    }
    if (!scans.length) fail(409, 'No ready scan has points there.');
    const stamp = new Date().toISOString().slice(0, 10);
    const name = `${p.name}-${label}-${stamp}`.replace(/[/\\:*?"<>|]+/g, '_');
    const job = exports.start({ userId: user.id, projectId: p.id, name, format: b.format },
      { dirs: scans.map((s) => scanDir(cfg, p.id, s.id)), keeps: scans.map((s) => pendingKeeps(db, s.id, p)), inside, touches, classes });
    res.status(202).json(toJob(job));
  }));

  r.get('/projects/:id/points-exports', wrap((req, res) => {
    const user = needUser(req);
    const p = access.visibleProject(req, req.params.id);
    res.json(exports.list(user.id, p.id).map(toJob));
  }));

  const own = (req) => {
    const user = needUser(req);
    const j = exports.get(String(req.params.id));
    if (!j || j.userId !== user.id) fail(404, 'No such export.');
    return j;
  };
  r.get('/points-exports/:id', wrap((req, res) => res.json(toJob(own(req)))));
  r.get('/points-exports/:id/file', wrap((req, res) => {
    const j = own(req);
    if (j.state !== 'ready') fail(409, 'The export is not finished.');
    res.set('Content-Type', 'application/octet-stream');
    res.set('Content-Disposition', disposition(j.name));
    res.sendFile(exports.file(j));
  }));
  r.delete('/points-exports/:id', wrap((req, res) => {
    const j = own(req);
    if (j.state === 'running') fail(409, 'The export is running.');
    exports.remove(j);
    res.status(204).end();
  }));
  return r;
}
