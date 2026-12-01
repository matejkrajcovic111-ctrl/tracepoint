// Changing several objects at once (a moved vertex and the points on it): all or nothing, one undo step.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startInstance, teamProject } from './helpers.js';

const P = [-487300.556, -1212548.976, 266.002];
const V = [P, [P[0] + 1, P[1], P[2]], [P[0] + 1, P[1] + 1, P[2] + 0.5]];
const TO = [P[0] + 2, P[1] - 1, P[2] + 0.3];

describe('changing several objects together', () => {
  let inst; let t; let zero;
  const pid = () => t.project.id;
  const upd = (who, items) => who.post(`/api/projects/${pid()}/entities/update`, { items });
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

  it('moves a vertex and its point in one request, and back with one undo', async () => {
    const [poly, p0] = await make(t.jano);
    const r = await upd(t.jano, [
      { id: poly.id, version: poly.version, geometry: { v: [TO, V[1], V[2]], closed: false } },
      { id: p0.id, version: p0.version, geometry: { p: TO } },
    ]);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.map((e) => e.id), [poly.id, p0.id]);
    assert.deepEqual(r.data[1].geometry.p, TO);
    assert.equal(r.data[1].props.number, p0.props.number, 'the point keeps its number');
    const u = await t.jano.post(`/api/projects/${pid()}/undo`, {});
    assert.equal(u.status, 200, JSON.stringify(u.data));
    const now = await ents(t.jano);
    assert.deepEqual(now.find((e) => e.id === poly.id).geometry.v[0], P);
    assert.deepEqual(now.find((e) => e.id === p0.id).geometry.p, P);
  });

  it('changes nothing when one of them was changed meanwhile', async () => {
    const [poly, p0] = await make(t.jano);
    const r = await upd(t.jano, [
      { id: poly.id, version: poly.version, geometry: { v: [TO, V[1], V[2]], closed: false } },
      { id: p0.id, version: p0.version - 1, geometry: { p: TO } },
    ]);
    assert.equal(r.status, 409);
    assert.deepEqual((await ents(t.jano)).find((e) => e.id === poly.id).geometry.v[0], P);
  });

  it('refuses bad geometry, someone else’s object and an empty list', async () => {
    const [poly] = await make(t.jano);
    assert.equal((await upd(t.jano, [{ id: poly.id, version: poly.version, geometry: { v: [P] } }])).status, 400);
    const [mpoly] = await make(t.master);
    assert.equal((await upd(t.jano, [{ id: mpoly.id, version: mpoly.version, geometry: { v: V } }])).status, 404);
    assert.equal((await upd(t.jano, [])).status, 400);
  });

  it('moves objects to another layer in one request and back with one undo', async () => {
    const other = (await t.master.post(`/api/projects/${pid()}/layers`, { name: 'Budovy-2c', color: 3 })).data;
    const [poly, p0] = await make(t.jano);
    const r = await upd(t.jano, [{ id: poly.id, version: poly.version, layerId: other.id }, { id: p0.id, version: p0.version, layerId: other.id }]);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.map((e) => e.layerId), [other.id, other.id]);
    assert.deepEqual(r.data[0].geometry.v, V, 'the shape stays');
    assert.equal((await t.jano.post(`/api/projects/${pid()}/undo`, {})).status, 200);
    const now = await ents(t.jano);
    assert.equal(now.find((e) => e.id === poly.id).layerId, zero);
    assert.equal(now.find((e) => e.id === p0.id).layerId, zero);
  });

  it('refuses a layer of another project or someone else’s personal layer', async () => {
    const [poly] = await make(t.jano);
    assert.equal((await upd(t.jano, [{ id: poly.id, version: poly.version, layerId: 999999 }])).status, 400);
    const mine = (await t.master.post(`/api/projects/${pid()}/layers`, { name: 'Master-own-2c', color: 1, personal: true })).data;
    assert.ok(mine.ownerId);
    assert.equal((await upd(t.jano, [{ id: poly.id, version: poly.version, layerId: mine.id }])).status, 403);
  });

  it('changes the code of several points in one request; their numbers stay', async () => {
    const [, p0, p1] = await make(t.jano);
    const r = await upd(t.jano, [{ id: p0.id, version: p0.version, props: { code: '527' } }, { id: p1.id, version: p1.version, props: { code: '527' } }]);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.map((e) => e.props.code), ['527', '527']);
    assert.deepEqual(r.data.map((e) => e.props.number), [p0.props.number, p1.props.number]);
    assert.equal((await t.jano.post(`/api/projects/${pid()}/undo`, {})).status, 200);
    assert.equal((await ents(t.jano)).find((e) => e.id === p0.id).props.code, p0.props.code);
  });
});
