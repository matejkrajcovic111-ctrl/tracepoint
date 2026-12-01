// /api/trash: the bin (masters only).
import express from 'express';
import { fail, needMaster, wrap } from '../lib/http.js';
import { restoreItem } from '../lib/restore.js';
import { emptyTrash, getTrashDays, listTrash, purgeItem, setTrashDays } from '../lib/trash.js';

export function trashRouter({ cfg, db, converter, live }) {
  const r = express.Router();
  const changed = () => live?.send((u) => u.role === 'master', { type: 'trash-changed' });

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
    const restored = await restoreItem(db, cfg, converter, Number(req.params.id), { withProject: req.body?.withProject === true });
    changed();
    live?.send(() => true, { type: 'projects-changed' });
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
