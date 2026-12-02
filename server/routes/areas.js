// Work areas: /api/projects/:id/areas and /api/areas/:id. Masters make and manage areas; a worker sees the areas
// assigned to them. An area has no cloud of its own: the viewer shows the project's scans and hides the outside.
import express from 'express';
import { extentTouches, polygonsOverlap, validatePolygon } from '../lib/areas.js';
import { fail, needMaster, needUser, text, wrap } from '../lib/http.js';

const COLOR = /^#[0-9a-f]{6}$/i;
/** The viewer's filter holds this many corners per polygon (web/src/viewer/deletions.ts). */
export const MAX_AREA_CORNERS = 200;

export function areasRouter({ db, live, access }) {
  const r = express.Router();

  const row = (id) => db.prepare(`SELECT a.*, u.display_name AS worker_name,
      (SELECT COUNT(*) FROM entities e WHERE e.area_id = a.id AND e.deleted_at IS NULL) AS object_count
    FROM areas a LEFT JOIN users u ON u.id = a.worker_id WHERE a.id = ?`).get(id);
  /** The height range of the ready scans an area touches ([null, null] when none). */
  const heights = (projectId, poly) => {
    let lo = null, hi = null;
    for (const s of db.prepare(`SELECT min_x, min_y, min_z, max_x, max_y, max_z FROM scans
        WHERE project_id = ? AND status = 'ready' AND deleted_at IS NULL AND min_x IS NOT NULL`).all(projectId)) {
      if (!extentTouches(poly, [s.min_x, s.min_y], [s.max_x, s.max_y])) continue;
      lo = lo == null ? s.min_z : Math.min(lo, s.min_z);
      hi = hi == null ? s.max_z : Math.max(hi, s.max_z);
    }
    return [lo, hi];
  };
  const toArea = (a) => {
    const polygon = JSON.parse(a.polygon);
    const [minZ, maxZ] = heights(a.project_id, polygon);
    return {
      id: a.id, projectId: a.project_id, name: a.name, polygon, color: a.color,
      workerId: a.worker_id, workerName: a.worker_name ?? null, status: 'ready', minZ, maxZ, objectCount: a.object_count ?? 0,
    };
  };
  /** Masters, and the area's worker. */
  const audience = (a) => (u) => u.role === 'master' || u.id === a.worker_id;
  const changed = (a, before = null) => {
    const msg = { type: 'area-changed', projectId: a.project_id, areaId: a.id };
    live?.send((u) => audience(a)(u) || (before != null && u.id === before), msg);
  };

  /** An area the user may see (404 otherwise). */
  const visibleArea = (req, id) => {
    const user = needUser(req);
    const a = row(Number(id));
    if (!a || !access.canUseArea(user, a)) fail(404, 'No such area.');
    return a;
  };

  /** An active user who can be given an area; a worker becomes a member of the project. */
  const assignee = (projectId, workerId) => {
    if (workerId == null) return null;
    const u = db.prepare('SELECT id, role, active FROM users WHERE id = ?').get(Number(workerId));
    if (!u || !u.active) fail(400, 'Choose an active user for the area.');
    if (u.role === 'worker') db.prepare('INSERT OR IGNORE INTO project_members (project_id, user_id) VALUES (?, ?)').run(projectId, u.id);
    return u.id;
  };

  const colorOf = (c) => {
    if (typeof c !== 'string' || !COLOR.test(c)) fail(400, 'The colour must look like #3b82f6.');
    return c.toLowerCase();
  };

  /**
   * Masters: what happened in each area of the project. byWorker: objects there drawn by the area's worker;
   * changes7d: drawing, editing and deleting there in the last 7 days; lastAt / lastBy: the latest change;
   * days: changes per day for the last 14 days (UTC), today last.
   */
  const activity = (projectId) => {
    const DAY = 86_400_000;
    const today = Math.floor(Date.now() / DAY);
    const out = new Map();
    const of = (id) => {
      if (!out.has(id)) out.set(id, { byWorker: 0, changes7d: 0, lastAt: null, lastBy: null, days: new Array(14).fill(0) });
      return out.get(id);
    };
    for (const a of db.prepare('SELECT id FROM areas WHERE project_id = ?').all(projectId)) of(a.id);
    const ops = db.prepare(`SELECT e.area_id, o.at, u.display_name AS who FROM operations o
        JOIN entities e ON e.id = o.entity_id LEFT JOIN users u ON u.id = o.user_id
        WHERE o.project_id = ? AND e.area_id IS NOT NULL AND o.undone = 0 ORDER BY o.id`).all(projectId);
    for (const o of ops) {
      const a = of(o.area_id);
      const t = Date.parse(o.at), ago = today - Math.floor(t / DAY);
      if (ago < 7) a.changes7d++;
      if (ago >= 0 && ago < 14) a.days[13 - ago]++;
      if (!a.lastAt || t >= Date.parse(a.lastAt)) { a.lastAt = o.at; a.lastBy = o.who ?? null; }
    }
    for (const c of db.prepare(`SELECT e.area_id, COUNT(*) AS n FROM entities e JOIN areas a ON a.id = e.area_id
        WHERE e.project_id = ? AND e.deleted_at IS NULL AND e.author_id = a.worker_id GROUP BY e.area_id`).all(projectId)) {
      of(c.area_id).byWorker = c.n;
    }
    return out;
  };

  r.get('/projects/:id/areas', wrap((req, res) => {
    const user = needUser(req);
    const p = access.visibleProject(req, req.params.id);
    const ids = db.prepare('SELECT id FROM areas WHERE project_id = ? ORDER BY id').all(p.id).map((x) => x.id);
    const list = ids.map(row).filter((a) => access.canUseArea(user, a)).map(toArea);
    if (user.role === 'master') {
      const act = activity(p.id);
      for (const a of list) a.activity = act.get(a.id);
    }
    res.json(list);
  }));

  r.post('/projects/:id/areas', wrap((req, res) => {
    needMaster(req);
    const p = access.visibleProject(req, req.params.id);
    const b = req.body || {};
    const name = text(b.name, { field: 'Area name', max: 80 });
    let poly;
    try { poly = validatePolygon(b.polygon, { maxCorners: MAX_AREA_CORNERS }); } catch (e) { fail(400, e.message); }
    const other = access.projectAreas(p.id).find((a) => polygonsOverlap(a.poly, poly));
    if (other) fail(409, `This area overlaps the area "${other.name}". Areas may share a border but not overlap.`);
    const color = colorOf(b.color);
    const workerId = assignee(p.id, b.workerId);
    const id = Number(db.prepare(`INSERT INTO areas (project_id, name, polygon, color, worker_id, created_by) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(p.id, name, JSON.stringify(poly), color, workerId, req.user.id).lastInsertRowid);
    const a = row(id);
    changed(a);
    res.status(201).json(toArea(a));
  }));

  r.patch('/areas/:id', wrap((req, res) => {
    needMaster(req);
    const a = visibleArea(req, req.params.id);
    const b = req.body || {};
    const name = b.name === undefined ? a.name : text(b.name, { field: 'Area name', max: 80 });
    const color = b.color === undefined ? a.color : colorOf(b.color);
    const workerId = b.workerId === undefined ? a.worker_id : assignee(a.project_id, b.workerId);
    db.prepare('UPDATE areas SET name = ?, color = ?, worker_id = ? WHERE id = ?').run(name, color, workerId, a.id);
    const n = row(a.id);
    changed(n, a.worker_id);
    res.json(toArea(n));
  }));

  r.delete('/areas/:id', wrap((req, res) => {
    needMaster(req);
    const a = visibleArea(req, req.params.id);
    // Its objects stay in the project (area_id → NULL by the foreign key).
    db.prepare('DELETE FROM areas WHERE id = ?').run(a.id);
    live?.send(audience(a), { type: 'area-deleted', projectId: a.project_id, areaId: a.id });
    res.json({ ok: true });
  }));

  return r;
}
