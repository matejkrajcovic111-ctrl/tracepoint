// Several objects made in one go (a polyline with points at its vertices, points added to a polyline's vertices):
// one request, one undo step.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startInstance, teamProject } from './helpers.js';

const P = [-487300.556, -1212548.976, 266.002];
const V = [P, [P[0] + 1, P[1], P[2]], [P[0] + 1, P[1] + 1, P[2] + 0.5]];

describe('objects made together', () => {
  let inst; let t; let zero;
  const pid = () => t.project.id;
  const batch = (who, items) => who.post(`/api/projects/${pid()}/entities/batch`, { items });
  const ents = async (who) => (await who.get(`/api/projects/${pid()}/entities`)).data;
  const withPoints = (layerId = zero, code = '618') => [
    { layerId, type: 'polyline', geometry: { v: V, closed: false } },
    ...V.map((p) => ({ layerId, type: 'point', geometry: { p }, props: { code } })),
  ];

  before(async () => {
    inst = await startInstance();
    t = await teamProject(inst, undefined, { workerAreas: true });
    zero = (await t.master.get(`/api/projects/${pid()}/layers`)).data[0].id;
  });
  after(() => inst.close());

  it('creates a polyline and points at its vertices in one request, numbered in turn', async () => {
    const r = await batch(t.jano, withPoints());
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.deepEqual(r.data.map((e) => e.type), ['polyline', 'point', 'point', 'point']);
    assert.deepEqual(r.data.slice(1).map((e) => e.props.number), [10001, 10002, 10003]);
    assert.deepEqual(r.data.slice(1).map((e) => e.props.code), ['618', '618', '618']);
  });

  it('undoes and redoes them as one step', async () => {
    const before = (await ents(t.jano)).length;
    const u = await t.jano.post(`/api/projects/${pid()}/undo`, {});
    assert.equal(u.status, 200, JSON.stringify(u.data));
    assert.equal(u.data.removedIds.length, 4);
    assert.equal((await ents(t.jano)).length, before - 4);
    const r = await t.jano.post(`/api/projects/${pid()}/redo`, {});
    assert.equal(r.data.entities.length, 4);
    const back = await ents(t.jano);
    assert.equal(back.length, before);
    assert.deepEqual(back.filter((e) => e.type === 'point').map((e) => e.props.number), [10001, 10002, 10003]);
  });

  it('refuses the whole step when someone else changed one of them since', async () => {
    const made = (await batch(t.eva, withPoints())).data;
    const pt = made[2];
    assert.equal((await t.master.patch(`/api/entities/${pt.id}`, { version: pt.version, props: { code: '527' } })).status, 200);
    const before = (await ents(t.eva)).length;
    assert.equal((await t.eva.post(`/api/projects/${pid()}/undo`, {})).status, 409);
    assert.equal((await ents(t.eva)).length, before, 'nothing of the group was undone');
  });

  it('makes nothing when one item is wrong', async () => {
    const before = (await ents(t.jano)).length;
    const bad = withPoints();
    bad[2] = { ...bad[2], geometry: { p: [1, 2] } };
    assert.equal((await batch(t.jano, bad)).status, 400);
    assert.equal((await batch(t.jano, [])).status, 400);
    assert.equal((await batch(t.jano, 'nope')).status, 400);
    const evaLayer = (await t.eva.post(`/api/projects/${pid()}/layers`, { name: 'Evina' })).data;
    assert.equal((await batch(t.jano, withPoints(evaLayer.id))).status, 403);
    assert.equal((await ents(t.jano)).length, before);
    const next = (await batch(t.jano, withPoints())).data;
    assert.equal(next[1].props.number, 10004, 'no numbers used up by the refused requests');
  });

  it('sends every new object live to masters', async () => {
    const { default: WebSocket } = await import('ws');
    const ws = new WebSocket(`${inst.base.replace('http', 'ws')}/ws`, { headers: { cookie: t.master.cookie } });
    const got = [];
    ws.on('message', (d) => got.push(JSON.parse(String(d))));
    await new Promise((r) => ws.once('open', r));
    const made = (await batch(t.jano, withPoints())).data;
    await new Promise((r) => setTimeout(r, 150));
    ws.close();
    for (const e of made) assert.ok(got.some((m) => m.type === 'entity' && m.entity.id === e.id));
  });
});
