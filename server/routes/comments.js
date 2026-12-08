// Comments and tasks pinned at a point in 3D. Masters see all of a project's; a worker only those pinned inside one
// of their own work areas there (as photos), and pins only there. Whoever sees one ticks a task done (or opens it
// again); the author or a master edits the text, the task and its assignee, or deletes it. Every change goes at
// once to those who see it (live: 'comment', 'comment-deleted').
import express from 'express';
import { insidePolygon } from '../lib/areas.js';
import { fail, needUser, wrap } from '../lib/http.js';

const MAX_TEXT = 2000;

const SELECT = `SELECT c.*, a.display_name AS author_name, s.display_name AS assignee_name, d.display_name AS done_by_name
  FROM comments c LEFT JOIN users a ON a.id = c.author_id LEFT JOIN users s ON s.id = c.assignee_id LEFT JOIN users d ON d.id = c.done_by`;

const toComment = (r) => ({
  id: r.id, projectId: r.project_id, p: [r.x, r.y, r.z], text: r.text, authorId: r.author_id, authorName: r.author_name ?? null,
  task: r.task === 1, assigneeId: r.assignee_id, assigneeName: r.assignee_name ?? null,
  doneAt: r.done_at, doneByName: r.done_by_name ?? null, createdAt: r.created_at, updatedAt: r.updated_at,
});

function cleanText(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) fail(400, 'Write the comment.');
  if (s.length > MAX_TEXT) fail(400, `A comment can have at most ${MAX_TEXT} characters.`);
  return s;
}

export function commentsRouter({ db, live, access }) {
  const r = express.Router();
  const row = (id) => db.prepare(`${SELECT} WHERE c.id = ? AND c.deleted_at IS NULL`).get(id);
  /** The outlines of a worker's own work areas in a project. */
  const areasOf = (projectId, userId) => db.prepare('SELECT polygon FROM areas WHERE project_id = ? AND worker_id = ?')
    .all(projectId, userId).map((a) => JSON.parse(a.polygon));
  /** Does this person see a comment at p (x, y): masters all; a worker inside one of their own areas. */
  const sees = (user, projectId, p) => user.role === 'master' || areasOf(projectId, user.id).some((poly) => insidePolygon(poly, p[0], p[1]));
  /** A test for one person on a list of comment rows of one project (their areas read once). */
  const seer = (user, projectId) => {
    if (user.role === 'master') return () => true;
    const polys = areasOf(projectId, user.id);
    return (c) => polys.some((poly) => insidePolygon(poly, c.x, c.y));
  };
  const tell = (c, msg) => {
    const members = access.projectAudience(c.project_id);
    live?.send((u) => members(u) && sees(u, c.project_id, [c.x, c.y]), { projectId: c.project_id, ...msg });
  };
  /** An assignee must be a member of the project (or a master) who sees the pin at p; null clears it. */
  const assignee = (projectId, v, p) => {
    if (v == null) return null;
    const u = db.prepare('SELECT id, role FROM users WHERE id = ?').get(Number(v));
    if (!u || (u.role !== 'master' && !access.isMember(u.id, projectId))) fail(400, 'Assign the task to someone in this project.');
    if (!sees(u, projectId, p)) fail(400, 'This person has no work area where the task is pinned.');
    return u.id;
  };
  /** A comment of a project the user sees. */
  const own = (req) => {
    const user = needUser(req);
    const c = row(Number(req.params.id));
    if (!c) fail(404, 'No such comment.');
    access.visibleProject(req, c.project_id);
    if (!sees(user, c.project_id, [c.x, c.y])) fail(404, 'No such comment.');
    return { user, c, mine: user.role === 'master' || c.author_id === user.id };
  };

  r.get('/projects/:id/comments', wrap((req, res) => {
    const user = needUser(req);
    const p = access.visibleProject(req, req.params.id);
    const mine = seer(user, p.id);
    res.json(db.prepare(`${SELECT} WHERE c.project_id = ? AND c.deleted_at IS NULL ORDER BY c.id`).all(p.id).filter(mine).map(toComment));
  }));

  // Who a task can go to: the project's members and the masters (names only; workers may not list all users).
  r.get('/projects/:id/people', wrap((req, res) => {
    const p = access.visibleProject(req, req.params.id);
    res.json(db.prepare(`SELECT id, display_name FROM users WHERE role = 'master'
      OR id IN (SELECT user_id FROM project_members WHERE project_id = ?) ORDER BY display_name COLLATE NOCASE`).all(p.id)
      .map((u) => ({ id: u.id, displayName: u.display_name })));
  }));

  r.post('/projects/:id/comments', wrap((req, res) => {
    const user = needUser(req);
    const p = access.visibleProject(req, req.params.id);
    const b = req.body ?? {};
    if (!Array.isArray(b.p) || b.p.length !== 3 || !b.p.every((v) => Number.isFinite(v) && Math.abs(v) < 1e8)) fail(400, 'A comment needs a point (x, y, z).');
    if (!sees(user, p.id, b.p)) fail(403, 'Pin comments inside your work area.');
    const text = cleanText(b.text);
    const task = b.task === true;
    const who = task ? assignee(p.id, b.assigneeId, b.p) : null;
    const id = db.prepare('INSERT INTO comments (project_id, x, y, z, text, author_id, task, assignee_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(p.id, b.p[0], b.p[1], b.p[2], text, user.id, task ? 1 : 0, who).lastInsertRowid;
    const made = row(Number(id));
    const c = toComment(made);
    tell(made, { type: 'comment', comment: c });
    res.status(201).json(c);
  }));

  r.patch('/comments/:id', wrap((req, res) => {
    const { user, c, mine } = own(req);
    const b = req.body ?? {};
    const set = [], vals = [];
    if (b.text !== undefined || b.task !== undefined || b.assigneeId !== undefined) {
      if (!mine) fail(403, 'Only its author or a master can change this comment.');
      if (b.text !== undefined) { set.push('text = ?'); vals.push(cleanText(b.text)); }
      const task = b.task === undefined ? c.task === 1 : b.task === true;
      if (b.task !== undefined) { set.push('task = ?'); vals.push(task ? 1 : 0); }
      if (b.assigneeId !== undefined || !task) { set.push('assignee_id = ?'); vals.push(task ? assignee(c.project_id, b.assigneeId, [c.x, c.y]) : null); }
      if (!task) set.push('done_at = NULL', 'done_by = NULL');
    }
    if (b.done !== undefined) {
      if (b.done === true) { set.push("done_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')", 'done_by = ?'); vals.push(user.id); }
      else set.push('done_at = NULL', 'done_by = NULL');
    }
    if (!set.length) fail(400, 'Nothing to change.');
    db.prepare(`UPDATE comments SET ${set.join(', ')}, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`).run(...vals, c.id);
    const out = toComment(row(c.id));
    tell(c, { type: 'comment', comment: out });
    res.json(out);
  }));

  r.delete('/comments/:id', wrap((req, res) => {
    const { c, mine } = own(req);
    if (!mine) fail(403, 'Only its author or a master can delete this comment.');
    db.prepare("UPDATE comments SET deleted_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?").run(c.id);
    tell(c, { type: 'comment-deleted', commentId: c.id });
    res.status(204).end();
  }));
  return r;
}
