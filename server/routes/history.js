// Who drew what, and when: an object's history (everyone who sees the object), restoring an earlier version and the
// project's recent changes (masters). The history is the object's operations that are not undone, oldest first.
import express from 'express';
import { createEntityStore, toEntity } from '../lib/entities.js';
import { fail, needMaster, needUser, wrap } from '../lib/http.js';

const RECENT = 200;

/** An operation's snapshot for the browser (null for "before" of a create). */
const state = (s) => {
  if (s == null) return null;
  const x = JSON.parse(s);
  return { layerId: x.layer_id, geometry: JSON.parse(x.geometry), props: JSON.parse(x.props), deleted: x.deleted };
};
const toChange = (o) => ({
  opId: o.id, entityId: o.entity_id, kind: o.kind, at: o.at, userId: o.user_id, userName: o.user_name ?? null,
  before: state(o.before), after: state(o.after),
});

export function historyRouter({ db, live, access }) {
  const r = express.Router();
  const store = createEntityStore(db);

  /** An object (also a deleted one) this person sees: masters in any project they see, workers in their open area. */
  const seenEntity = (req, id) => {
    const user = needUser(req);
    const e = store.row(Number(id));
    if (!e || !access.canSeeProject(user, e.project_id)) fail(404, 'No such object.');
    const area = access.viewArea(req, e.project_id);
    if (area && !access.inArea(area, e)) fail(404, 'No such object.');
    return e;
  };

  r.get('/entities/:id/history', wrap((req, res) => {
    const e = seenEntity(req, req.params.id);
    const changes = db.prepare(`SELECT o.*, u.display_name AS user_name FROM operations o
      LEFT JOIN users u ON u.id = o.user_id WHERE o.undone = 0 AND o.entity_id = ? ORDER BY o.id`).all(e.id);
    res.json({ entity: toEntity(e), deleted: e.deleted_at != null, version: e.version, changes: changes.map(toChange) });
  }));

  // { opId, state: 'after' (default) | 'before', version }: that operation's state of the object comes back.
  r.post('/entities/:id/restore', wrap((req, res) => {
    const user = needMaster(req);
    const e = seenEntity(req, req.params.id);
    const b = req.body ?? {};
    const op = db.prepare('SELECT * FROM operations WHERE id = ? AND entity_id = ? AND undone = 0').get(Number(b.opId), e.id);
    if (!op) fail(404, 'No such change of this object.');
    if (b.version !== e.version) fail(409, 'This object was changed meanwhile. Reload and try again.');
    const target = b.state === 'before' ? op.before : op.after;
    if (target == null || JSON.parse(target).deleted) fail(400, 'Choose a version in which the object exists.');
    const n = store.restore(e, user.id, target);
    live?.send(access.entityAudience(n), { type: 'entity', projectId: n.project_id, entity: toEntity(n) });
    res.json(toEntity(n));
  }));

  r.get('/projects/:id/changes', wrap((req, res) => {
    needMaster(req);
    const p = access.visibleProject(req, req.params.id);
    const who = req.query.userId != null && req.query.userId !== '' ? Number(req.query.userId) : null;
    const byWho = who != null ? 'AND o.user_id = ?' : '';
    const rows = db.prepare(`SELECT o.*, u.display_name AS user_name, e.type, e.props AS now_props, e.deleted_at
      FROM operations o JOIN entities e ON e.id = o.entity_id LEFT JOIN users u ON u.id = o.user_id
      WHERE o.project_id = ? AND o.undone = 0 ${byWho}
      ORDER BY o.id DESC LIMIT ${RECENT}`).all(...(who != null ? [p.id, who] : [p.id]));
    res.json(rows.map((o) => {
      const props = JSON.parse(o.now_props);
      return { ...toChange(o), type: o.type, number: props.number ?? null, code: props.code ?? null, deletedNow: o.deleted_at != null };
    }));
  }));

  return r;
}
