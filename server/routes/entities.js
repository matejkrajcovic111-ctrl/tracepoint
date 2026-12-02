// /api/projects/:id/entities, /api/entities/:id, undo and redo. Workers change their own whole-project drawing and
// everything in the areas assigned to them (also an earlier worker's), and whatever they draw or reshape must lie
// entirely inside the area they work in (access.drawCheck); masters everything. Changes go live to masters,
// the author and the workers of the areas the object shows in.
import express from 'express';
import { createEntityStore, toEntity, validateEntity } from '../lib/entities.js';
import { fail, needUser, wrap } from '../lib/http.js';
import { canSeeLayer } from './layers.js';

/** Above this many objects in one change, others reload the drawing instead of getting each object. */
export const BIG = 200;

export function entitiesRouter({ db, live, access }) {
  const r = express.Router();
  const store = createEntityStore(db);

  const audience = (e) => access.entityAudience(e);
  const announce = (e) => {
    if (e.deleted_at) live?.send(audience(e), { type: 'entity-deleted', projectId: e.project_id, entityId: e.id });
    else live?.send(audience(e), { type: 'entity', projectId: e.project_id, entity: toEntity(e) });
  };
  /** Many objects: one by one up to BIG, else one "reload the drawing" (thousands of messages swamped every browser). */
  const announceAll = (projectId, list) => {
    if (list.length > BIG) live?.send(access.projectAudience(projectId), { type: 'entities-reload', projectId });
    else for (const e of list) announce(e);
  };

  /** A layer of this project the user may draw on: visible to them and not someone else's personal layer. */
  const drawLayer = (user, projectId, layerId) => {
    const l = db.prepare('SELECT * FROM layers WHERE id = ? AND project_id = ?').get(Number(layerId), projectId);
    if (!l) fail(400, 'Choose a layer of this project.');
    if ((l.owner_id != null && l.owner_id !== user.id) || !canSeeLayer(user, l)) fail(403, "This is someone else's personal layer.");
    return l;
  };

  /** A live entity this user may change (404 when they may not even see it). */
  const ownEntity = (req, id) => {
    const user = needUser(req);
    const e = store.row(Number(id));
    if (!e || e.deleted_at || !access.canSeeProject(user, e.project_id)) fail(404, 'No such object.');
    if (!access.canChangeEntity(user, e)) fail(404, 'No such object.');
    return e;
  };

  r.get('/projects/:id/entities', wrap((req, res) => {
    const user = needUser(req);
    const p = access.visibleProject(req, req.params.id);
    res.json(access.visibleEntities(user, p.id, access.viewArea(req, p.id)).map(toEntity));
  }));

  r.post('/projects/:id/entities', wrap((req, res) => {
    const user = needUser(req);
    const p = access.visibleProject(req, req.params.id);
    const b = req.body || {};
    const { geometry, props } = validateEntity(b.type, b.geometry, b.props ?? {});
    access.drawCheck(req, p.id)(b.type, geometry);
    const layer = drawLayer(user, p.id, b.layerId);
    const areaId = access.areaOf(req, p.id)?.id ?? null;
    const e = store.create({ projectId: p.id, userId: user.id, layerId: layer.id, type: b.type, geometry, props, areaId });
    announce(e);
    res.status(201).json(toEntity(e));
  }));

  r.patch('/entities/:id', wrap((req, res) => {
    const user = needUser(req);
    const e = ownEntity(req, req.params.id);
    const b = req.body || {};
    if (b.version !== e.version) fail(409, 'This object was changed meanwhile. Reload and try again.');
    const v = validateEntity(e.type, b.geometry ?? JSON.parse(e.geometry), b.props ?? JSON.parse(e.props));
    if (b.geometry !== undefined) access.drawCheck(req, e.project_id)(e.type, v.geometry);
    const layerId = b.layerId === undefined ? undefined : drawLayer(user, e.project_id, b.layerId).id;
    const n = store.update(e, user.id, {
      layerId, geometry: b.geometry === undefined ? undefined : v.geometry, props: b.props === undefined ? undefined : v.props,
    });
    announce(n);
    res.json(toEntity(n));
  }));

  r.delete('/entities/:id', wrap((req, res) => {
    const user = needUser(req);
    const e = ownEntity(req, req.params.id);
    announce(store.remove(e, user.id));
    res.json({ ok: true });
  }));

  // Several objects at once (a polyline with points at its vertices): all or nothing, one undo step.
  const MAX_BATCH = 20_000;
  r.post('/projects/:id/entities/batch', wrap((req, res) => {
    const user = needUser(req);
    const p = access.visibleProject(req, req.params.id);
    const items = req.body?.items;
    if (!Array.isArray(items) || !items.length || items.length > MAX_BATCH) fail(400, `Send 1 to ${MAX_BATCH} objects.`);
    const areaId = access.areaOf(req, p.id)?.id ?? null;
    const inside = access.drawCheck(req, p.id);
    const layers = new Map();
    const checked = items.map((b) => {
      const { geometry, props } = validateEntity(b?.type, b?.geometry, b?.props ?? {});
      inside(b.type, geometry);
      if (!layers.has(b.layerId)) layers.set(b.layerId, drawLayer(user, p.id, b.layerId).id);
      return { layerId: layers.get(b.layerId), type: b.type, geometry, props, areaId };
    });
    const made = store.createMany(p.id, user.id, checked);
    announceAll(p.id, made);
    res.status(201).json(made.map(toEntity));
  }));

  // Several objects changed together (a moved vertex and its points; a new layer or code): all or nothing, one undo step.
  r.post('/projects/:id/entities/update', wrap((req, res) => {
    needUser(req);
    const p = access.visibleProject(req, req.params.id);
    const items = req.body?.items;
    if (!Array.isArray(items) || !items.length || items.length > MAX_BATCH) fail(400, `Send 1 to ${MAX_BATCH} objects.`);
    const inside = access.drawCheck(req, p.id);
    const list = items.map((b) => {
      const e = ownEntity(req, b?.id);
      if (e.project_id !== p.id) fail(404, 'No such object.');
      if (b.version !== e.version) fail(409, 'This object was changed meanwhile. Reload and try again.');
      const v = validateEntity(e.type, b.geometry ?? JSON.parse(e.geometry), b.props ?? JSON.parse(e.props));
      if (b.geometry !== undefined) inside(e.type, v.geometry);
      // A new layer (Properties): one of this project the user may draw on.
      const layerId = b.layerId === undefined ? undefined : drawLayer(req.user, p.id, b.layerId).id;
      return { row: e, change: { layerId, geometry: b.geometry === undefined ? undefined : v.geometry, props: b.props === undefined ? undefined : v.props } };
    });
    const done = store.updateMany(list, req.user.id);
    announceAll(p.id, done);
    res.json(done.map(toEntity));
  }));

  // A modify command (trim, join, offset …): new, changed and deleted objects together, all or nothing, one undo step.
  r.post('/projects/:id/entities/apply', wrap((req, res) => {
    const user = needUser(req);
    const p = access.visibleProject(req, req.params.id);
    const b = req.body ?? {};
    const create = Array.isArray(b.create) ? b.create : [];
    const update = Array.isArray(b.update) ? b.update : [];
    const del = Array.isArray(b.delete) ? b.delete : [];
    const n = create.length + update.length + del.length;
    if (!n || n > MAX_BATCH) fail(400, `Send 1 to ${MAX_BATCH} objects.`);
    const areaId = access.areaOf(req, p.id)?.id ?? null;
    const inside = access.drawCheck(req, p.id);
    const layers = new Map();
    const made = create.map((c) => {
      const { geometry, props } = validateEntity(c?.type, c?.geometry, c?.props ?? {});
      inside(c.type, geometry);
      if (!layers.has(c.layerId)) layers.set(c.layerId, drawLayer(user, p.id, c.layerId).id);
      return { layerId: layers.get(c.layerId), type: c.type, geometry, props, areaId };
    });
    const own = (id) => {
      const e = ownEntity(req, id);
      if (e.project_id !== p.id) fail(404, 'No such object.');
      return e;
    };
    const changed = update.map((u) => {
      const e = own(u?.id);
      if (u.version !== e.version) fail(409, 'This object was changed meanwhile. Reload and try again.');
      const v = validateEntity(e.type, u.geometry ?? JSON.parse(e.geometry), u.props ?? JSON.parse(e.props));
      if (u.geometry !== undefined) inside(e.type, v.geometry);
      const layerId = u.layerId === undefined ? undefined : drawLayer(user, p.id, u.layerId).id;
      return { row: e, change: { layerId, geometry: u.geometry === undefined ? undefined : v.geometry, props: u.props === undefined ? undefined : v.props } };
    });
    const removed = [...new Set(del.map(Number))].map(own);
    const done = store.applyMany(p.id, user.id, { create: made, update: changed, remove: removed });
    const all = [...done.created, ...done.updated, ...done.deleted];
    announceAll(p.id, all);
    res.json({ created: done.created.map(toEntity), updated: done.updated.map(toEntity), deleted: done.deleted.map((e) => e.id) });
  }));

  // Several selected objects deleted together: all or nothing, one undo step.
  r.post('/projects/:id/entities/delete', wrap((req, res) => {
    needUser(req);
    const p = access.visibleProject(req, req.params.id);
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_BATCH || !ids.every(Number.isInteger)) fail(400, `Send 1 to ${MAX_BATCH} objects.`);
    const rows = [...new Set(ids)].map((id) => {
      const e = ownEntity(req, id);
      if (e.project_id !== p.id) fail(404, 'No such object.');
      return e;
    });
    const gone = store.removeMany(rows, req.user.id);
    announceAll(p.id, gone);
    res.json({ deleted: gone.map((e) => e.id) });
  }));

  for (const dir of ['undo', 'redo']) {
    r.post(`/projects/:id/${dir}`, wrap((req, res) => {
      const user = needUser(req);
      const p = access.visibleProject(req, req.params.id);
      const { entities, kind } = store[dir](p.id, user.id, (row) => access.canChangeEntity(user, row));
      // A big step (an import) is one "reload" message, not thousands of single ones.
      announceAll(p.id, entities);
      const [entity] = entities;
      res.json({
        entities: entities.filter((e) => !e.deleted_at).map(toEntity),
        removedIds: entities.filter((e) => e.deleted_at).map((e) => e.id),
        // the first object, as before groups existed
        entity: entity.deleted_at ? null : toEntity(entity), entityId: entity.id, kind,
      });
    }));
  }

  return r;
}
