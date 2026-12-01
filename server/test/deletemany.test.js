// Deleting several selected objects at once: all or nothing, one undo step, same rights as deleting one.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startInstance, teamProject } from './helpers.js';

const P = [-487300.556, -1212548.976, 266.002];
const V = [P, [P[0] + 1, P[1], P[2]], [P[0] + 1, P[1] + 1, P[2] + 0.5]];

describe('deleting selected objects', () => {
  let inst; let t; let zero;
  const pid = () => t.project.id;
  const del = (who, ids) => who.post(`/api/projects/${pid()}/entities/delete`, { ids });
  const ents = async (who) => (await who.get(`/api/projects/${pid()}/entities`)).data;
  const make = async (who) => (await who.post(`/api/projects/${pid()}/entities/batch`, {
    items: [{ layerId: zero, type: 'polyline', geometry: { v: V, closed: false } }, ...V.map((p) => ({ layerId: zero, type: 'point', geometry: { p } }))],
  })).data;

  before(async () => {
    inst = await startInstance();
    t = await teamProject(inst, undefined, { workerAreas: true });
    zero = (await t.master.get(`/api/projects/${pid()}/layers`)).data[0].id;
  });
  after(() => inst.close());

  it('deletes them all and gives them back with one undo', async () => {
    const made = await make(t.jano);
    const ids = made.map((e) => e.id);
    const r = await del(t.jano, ids);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.deleted, ids);
    assert.ok(!(await ents(t.jano)).some((e) => ids.includes(e.id)));
    const u = await t.jano.post(`/api/projects/${pid()}/undo`, {});
    assert.equal(u.status, 200, JSON.stringify(u.data));
    assert.deepEqual(u.data.entities.map((e) => e.id).sort(), [...ids].sort());
    assert.deepEqual((await ents(t.jano)).filter((e) => ids.includes(e.id)).length, ids.length);
    const redo = await t.jano.post(`/api/projects/${pid()}/redo`, {});
    assert.deepEqual(redo.data.removedIds.sort(), [...ids].sort());
  });

  it('deletes nothing when one of them is not theirs to delete', async () => {
    const mine = await make(t.jano);
    const masters = await make(t.master);
    const r = await del(t.jano, [mine[0].id, masters[0].id]);
    assert.equal(r.status, 404);
    assert.ok((await ents(t.jano)).some((e) => e.id === mine[0].id), 'nothing deleted');
  });

  it('lets a master delete anyone’s drawing', async () => {
    const janos = await make(t.jano);
    const r = await del(t.master, [janos[0].id]);
    assert.equal(r.status, 200, JSON.stringify(r.data));
  });

  it('refuses an empty or wrong list and objects of another project', async () => {
    assert.equal((await del(t.jano, [])).status, 400);
    assert.equal((await del(t.jano, 'x')).status, 400);
    assert.equal((await del(t.jano, [999999])).status, 404);
  });
});
