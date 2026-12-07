// /api/trash: the bin (masters only).
import express from 'express';
import { fail, needMaster, wrap } from '../lib/http.js';
import { areasTouching } from '../lib/convert.js';
import { restoreItem } from '../lib/restore.js';
import { emptyTrash, getTrashDays, listTrash, purgeItem, setTrashDays } from '../lib/trash.js';

export function trashRouter({ cfg, db, converter, live }) {
  const r = express.Router();
  const changed = () => live?.send((u) => u.role === 'master', { type: 'trash-changed' });
  // The workers of the areas the restored scans touch see them again (as when a new scan arrives).
  const tellAreas = (projectId, scanIds) => {
    const areas = new Set();
    for (const id of scanIds) {
      const sc = db.prepare('SELECT * FROM scans WHERE id = ? AND deleted_at IS NULL').get(id);
      if (sc?.min_x == null) continue;
      for (const a of areasTouching(db, projectId, [sc.min_x, sc.min_y, sc.min_z], [sc.max_x, sc.max_y, sc.max_z])) areas.add(a);
    }
    for (const areaId of areas) {
      const worker = db.prepare('SELECT worker_id FROM areas WHERE id = ?').get(areaId)?.worker_id;
      live?.send((u) => u.role === 'master' || u.id === worker, { type: 'area-changed', projectId, areaId });
    }
  };

  r.get('/trash', wrap((req, res) => {
    needMaster(req);
    const items = listTrash(db, cfg);
    res.json({ items, days: getTrashDays(db, cfg), totalBytes: items.reduce((s, i) => s + i.bytes, 0) });
  }));

  r.put('/trash/settings', wrap((req, res) => {
    needMaster(req);
    try { setTrashDays(db, req.body?.days); } catch (e) { fail(400, e.message); }
    changed();
    res.json({ days: getTrashDays(db, cfg) });
  }));

  r.post('/trash/:id/restore', wrap(async (req, res) => {
    needMaster(req);
    const item = db.prepare('SELECT kind, project_id, scan_id FROM trash_items WHERE id = ?').get(Number(req.params.id));
    const restored = await restoreItem(db, cfg, converter, Number(req.params.id), { withProject: req.body?.withProject === true });
    changed();
    live?.send(() => true, { type: 'projects-changed' });
    if (item) {
      const scanIds = item.kind === 'project'
        ? db.prepare('SELECT id FROM scans WHERE project_id = ? AND deleted_at IS NULL').all(item.project_id).map((x) => x.id)
        : [item.scan_id];
      tellAreas(item.project_id, scanIds);
    }
    res.json({ restored });
  }));

  r.delete('/trash/:id', wrap(async (req, res) => {
    needMaster(req);
    if (!(await purgeItem(db, cfg, Number(req.params.id)))) fail(404, 'No such item in the bin.');
    changed();
    res.json({ ok: true });
  }));

  r.delete('/trash', wrap(async (req, res) => {
    needMaster(req);
    await emptyTrash(db, cfg);
    changed();
    res.json({ ok: true });
  }));

  return r;
}
