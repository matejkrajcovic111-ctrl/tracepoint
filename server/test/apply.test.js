// A modify command's result in one request: new, changed and deleted objects together, one undo step.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startInstance, teamProject } from './helpers.js';

const P = [-487300.556, -1212548.976, 266.002];
const Q = [P[0] + 4, P[1], P[2]];

describe('apply: create, update and delete in one step', () => {
  let inst; let t; let zero;
  const pid = () => t.project.id;
  const apply = (who, body) => who.post(`/api/projects/${pid()}/entities/apply`, body);
  const ents = async (who) => (await who.get(`/api/projects/${pid()}/entities`)).data;

  before(async () => {
    inst = await startInstance();
    t = await teamProject(inst, undefined, { workerAreas: true });
    zero = (await t.master.get(`/api/projects/${pid()}/layers`)).data[0].id;
  });
  after(() => inst.close());

  it('trims a line into two (one changed, one new) and deletes another, then one undo restores all', async () => {
    const [line, other] = (await t.jano.post(`/api/projects/${pid()}/entities/batch`, { items: [
      { layerId: zero, type: 'line', geometry: { a: P, b: Q } },
      { layerId: zero, type: 'line', geometry: { a: Q, b: [Q[0], Q[1] + 1, Q[2]] } },
    ] })).data;
    const r = await apply(t.jano, {
      update: [{ id: line.id, version: line.version, geometry: { a: P, b: [P[0] + 1, P[1], P[2]] } }],
      create: [{ layerId: zero, type: 'line', geometry: { a: [P[0] + 3, P[1], P[2]], b: Q } }],
      delete: [other.id],
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.created.length, 1);
    assert.equal(r.data.updated.length, 1);
    assert.deepEqual(r.data.deleted, [other.id]);
    assert.equal((await ents(t.jano)).length, 2);
    assert.equal((await t.jano.post(`/api/projects/${pid()}/undo`, {})).status, 200);
    const back = await ents(t.jano);
    assert.deepEqual(back.map((e) => e.id).sort(), [line.id, other.id].sort());
    assert.deepEqual(back.find((e) => e.id === line.id).geometry.b, Q);
  });

  it('changes nothing when one part is refused (a stale version)', async () => {
    const [line] = (await t.jano.post(`/api/projects/${pid()}/entities/batch`, { items: [{ layerId: zero, type: 'line', geometry: { a: P, b: Q } }] })).data;
    const before = (await ents(t.jano)).length;
    const r = await apply(t.jano, {
      create: [{ layerId: zero, type: 'point', geometry: { p: P } }],
      update: [{ id: line.id, version: line.version - 1, geometry: { a: P, b: P.map((v) => v + 1) } }],
    });
    assert.equal(r.status, 409);
    assert.equal((await ents(t.jano)).length, before);
  });

  it('refuses an empty request and someone else’s object', async () => {
    assert.equal((await apply(t.jano, {})).status, 400);
    const [m] = (await t.master.post(`/api/projects/${pid()}/entities/batch`, { items: [{ layerId: zero, type: 'point', geometry: { p: P } }] })).data;
    assert.equal((await apply(t.jano, { delete: [m.id] })).status, 404);
  });
});
