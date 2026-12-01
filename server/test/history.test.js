// Who drew what, and when: an object's history, restoring an earlier version (masters), the project's recent changes.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startInstance, teamProject } from './helpers.js';

const P = [-487300.556, -1212548.976, 266.002];
const moved = [P[0] + 1, P[1], P[2]];

describe('object history', () => {
  let inst; let t; let zero; let other;
  const pid = () => t.project.id;
  const history = (who, id, o) => who.get(`/api/entities/${id}/history`, o);
  // The workers' areas (helpers.js) sit near 0,0; this point is drawn in Jano's area, so it is filed there.
  const point = (who, code = '618') => who.post(`/api/projects/${pid()}/entities`, { layerId: zero, type: 'point', geometry: { p: P }, props: { code } });

  before(async () => {
    inst = await startInstance();
    t = await teamProject(inst, undefined, { workerAreas: true });
    zero = (await t.master.get(`/api/projects/${pid()}/layers`)).data[0].id;
    other = (await t.master.post(`/api/projects/${pid()}/layers`, { name: 'Budovy' })).data.id;
  });
  after(() => inst.close());

  it('lists who drew and changed an object, oldest first, and says so on the object', async () => {
    const e = (await point(t.jano)).data;
    const m = (await t.master.patch(`/api/entities/${e.id}`, { version: e.version, geometry: { p: moved } })).data;
    const r = await history(t.master, e.id);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.changes.map((c) => [c.kind, c.userName]), [['create', 'Jano'], ['update', 'Matej']]);
    const [made, change] = r.data.changes;
    assert.equal(made.before, null);
    assert.deepEqual(made.after.geometry.p, P);
    assert.deepEqual(change.before.geometry.p, P);
    assert.deepEqual(change.after.geometry.p, moved);
    assert.match(change.at, /^\d{4}-\d\d-\d\dT/);
    assert.ok(change.opId > made.opId);
    // The object itself carries its author and its last change.
    assert.equal(m.authorName, 'Jano');
    assert.equal(m.changedByName, 'Matej');
    assert.equal(m.changedAt, change.at);
    assert.match(m.createdAt, /^\d{4}-/);
    const listed = (await t.master.get(`/api/projects/${pid()}/entities`)).data.find((x) => x.id === e.id);
    assert.equal(listed.changedByName, 'Matej');
  });

  it('an undone change is not history', async () => {
    const e = (await point(t.jano)).data;
    await t.jano.patch(`/api/entities/${e.id}`, { version: e.version, props: { code: '999' } });
    assert.equal((await t.jano.post(`/api/projects/${pid()}/undo`, {})).status, 200);
    assert.deepEqual((await history(t.jano, e.id)).data.changes.map((c) => c.kind), ['create']);
  });

  it('a worker sees the history of what is in their area only', async () => {
    const e = (await point(t.jano)).data;
    assert.equal((await history(t.jano, e.id)).status, 200);
    assert.equal((await history(t.eva, e.id)).status, 404);
    assert.equal((await history(t.jano, e.id, { headers: { 'x-tp-area': '' } })).status, 403);
  });

  it('a master restores an earlier version, also of a deleted object; undo takes it back', async () => {
    const e = (await point(t.jano, '100')).data;
    const v2 = (await t.jano.patch(`/api/entities/${e.id}`, { version: e.version, layerId: other, geometry: { p: moved } })).data;
    const first = (await history(t.master, e.id)).data.changes[0];
    const r = await t.master.post(`/api/entities/${e.id}/restore`, { opId: first.opId, version: v2.version });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual([r.data.geometry.p, r.data.layerId, r.data.props.code], [P, zero, '100']);
    assert.equal(r.data.changedByName, 'Matej');
    // Restoring is the master's own change: their undo puts the newer version back.
    const u = await t.master.post(`/api/projects/${pid()}/undo`, {});
    assert.equal(u.status, 200);
    assert.deepEqual(u.data.entity.geometry.p, moved);

    // Deleted: restoring the state before the delete brings it back.
    const now = u.data.entity;
    assert.equal((await t.jano.del(`/api/entities/${e.id}`)).status, 200);
    const h = (await history(t.master, e.id)).data;
    assert.equal(h.deleted, true);
    const del = h.changes.at(-1);
    assert.equal(del.kind, 'delete');
    const back = await t.master.post(`/api/entities/${e.id}/restore`, { opId: del.opId, state: 'before', version: h.version });
    assert.equal(back.status, 200, JSON.stringify(back.data));
    assert.deepEqual(back.data.geometry.p, now.geometry.p);
    assert.ok((await t.master.get(`/api/projects/${pid()}/entities`)).data.some((x) => x.id === e.id));
  });

  it('restoring is for masters, needs the current version and an operation of this object', async () => {
    const e = (await point(t.jano)).data;
    const [c] = (await history(t.master, e.id)).data.changes;
    assert.equal((await t.jano.post(`/api/entities/${e.id}/restore`, { opId: c.opId, version: e.version })).status, 403);
    assert.equal((await t.master.post(`/api/entities/${e.id}/restore`, { opId: c.opId, version: e.version + 5 })).status, 409);
    const f = (await point(t.jano)).data;
    const [cf] = (await history(t.master, f.id)).data.changes;
    assert.equal((await t.master.post(`/api/entities/${e.id}/restore`, { opId: cf.opId, version: e.version })).status, 404);
    // "after" of a delete is "gone": not a version to restore.
    await t.jano.del(`/api/entities/${f.id}`);
    const h = (await history(t.master, f.id)).data;
    assert.equal((await t.master.post(`/api/entities/${f.id}/restore`, { opId: h.changes.at(-1).opId, version: h.version })).status, 400);
  });

  it("lists the project's recent changes for masters, newest first, by person", async () => {
    const r = await t.master.get(`/api/projects/${pid()}/changes`);
    assert.equal(r.status, 200);
    const list = r.data;
    assert.ok(list.length >= 10);
    assert.ok(list.every((c, i) => i === 0 || c.opId < list[i - 1].opId), 'newest first');
    const c = list.find((x) => x.kind === 'delete');
    assert.equal(c.type, 'point');
    assert.equal(c.deletedNow, true);
    assert.ok(c.number > 10000);
    const jano = t.users.find((u) => u.username === 'jano').id;
    const mine = (await t.master.get(`/api/projects/${pid()}/changes?userId=${jano}`)).data;
    assert.ok(mine.length && mine.every((x) => x.userName === 'Jano'));
    assert.equal((await t.jano.get(`/api/projects/${pid()}/changes`)).status, 403);
  });
});
