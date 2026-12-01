// Classifying the scans of a project (masters, start page → right-click a project → Classify…): which scans are
// classified and how, and starting it for all or chosen scans.
import express from 'express';
import { serviceHealth } from '../lib/aiclassify.js';
import { fail, needMaster, wrap } from '../lib/http.js';

const METHODS = ['ground', 'ai'];

export function classifyRouter({ cfg, db, converter, access }) {
  const r = express.Router();
  const scansOf = (projectId) => db.prepare('SELECT * FROM scans WHERE project_id = ? AND deleted_at IS NULL ORDER BY id').all(projectId);
  const master = (req) => { needMaster(req); return access.visibleProject(req, req.params.id); };

  r.get('/projects/:id/classify', wrap(async (req, res) => {
    const p = master(req);
    const h = await serviceHealth(cfg.classifyUrl);
    res.json({
      methods: METHODS,
      // The AI service: running (with its graphics card) or why not.
      service: h.ok ? { ok: true, gpu: h.gpu?.name ?? null, model: h.model?.name ?? null } : { ok: false, error: h.error },
      scans: scansOf(p.id).map((s) => ({
        id: s.id, name: s.name, status: s.status, pointCount: s.point_count,
        classifyMethod: s.classify_method, classifiedAt: s.classified_at, state: converter.classifyState(s.id),
      })),
    });
  }));

  // { method: 'ground', scope: 'all' | 'chosen', scanIds }; busy scans are left out.
  // Stop: the waiting scans are dropped, the one in progress finishes.
  r.post('/projects/:id/classify/stop', wrap((req, res) => {
    const p = master(req);
    const r2 = converter.stopClassify(p.id);
    if (!r2.dropped && !r2.finishing) fail(409, 'No classification is running.');
    res.json(r2);
  }));

  r.post('/projects/:id/classify', wrap(async (req, res) => {
    const p = master(req);
    const { method, scope, scanIds } = req.body || {};
    if (!METHODS.includes(method)) fail(400, 'Choose how to classify.');
    if (method === 'ai') {
      const h = await serviceHealth(cfg.classifyUrl);
      if (!h.ok || !h.model) fail(409, h.ok ? 'The classification service has no model loaded.' : h.error);
    }
    if (scope !== 'all' && scope !== 'chosen') fail(400, 'Choose which scans: all or chosen.');
    let want = null;
    if (scope === 'chosen') {
      if (!Array.isArray(scanIds) || !scanIds.length || !scanIds.every(Number.isInteger)) fail(400, 'Choose the scans as a list.');
      const mine = new Set(scansOf(p.id).map((s) => s.id));
      if (!scanIds.every((id) => mine.has(id))) fail(400, 'A chosen scan is not in this project.');
      want = new Set(scanIds);
    }
    const picked = scansOf(p.id).filter((s) => s.status === 'ready' && (!want || want.has(s.id)) && !converter.isQueued(s.id));
    if (!picked.length) fail(409, 'No scan is ready to classify.');
    converter.enqueueClassify(picked.map((s) => s.id), method, req.user.id);
    res.status(202).json({ scanIds: picked.map((s) => s.id) });
  }));

  return r;
}
