// Drawn objects: create/change/delete with an operation log, per-user undo/redo, point numbers per person, live.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import WebSocket from 'ws';
import { startInstance, teamProject } from './helpers.js';

const P = [-487300.556, -1212548.976, 266.002];

/** A live connection as `who`; collects every message. */
async function listen(inst, who) {
  const ws = new WebSocket(`${inst.base.replace('http', 'ws')}/ws`, { headers: { cookie: who.cookie } });
  const messages = [];
  ws.on('message', (d) => messages.push(JSON.parse(String(d))));
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  return { messages, close: () => ws.close() };
}
const settle = () => new Promise((r) => setTimeout(r, 150));

describe('drawing on the server', () => {
  let inst; let t; let zero; let mine;
  const ents = (who, p = t.project.id) => who.get(`/api/projects/${p}/entities`).then((r) => r.data);
  const point = (who, code = '618', layerId = zero, p = t.project.id) =>
    who.post(`/api/projects/${p}/entities`, { layerId, type: 'point', geometry: { p: P }, props: { code } });

  before(async () => {
    inst = await startInstance();
    t = await teamProject(inst, undefined, { workerAreas: true });
    zero = (await t.master.get(`/api/projects/${t.project.id}/layers`)).data[0].id;
    mine = (await t.jano.post(`/api/projects/${t.project.id}/layers`, { name: 'janove' })).data.id;
  });
  after(() => inst.close());

  it('numbers points per person: the first to draw gets 10001…, the next 20001…', async () => {
    const a = await point(t.jano);
    assert.equal(a.status, 201, JSON.stringify(a.data));
    assert.equal(a.data.props.number, 10001);
    assert.equal(a.data.props.code, '618');
    assert.deepEqual(a.data.geometry.p, P); // float64 kept exactly
    assert.equal((await point(t.jano, '527')).data.props.number, 10002);
    assert.equal((await point(t.eva)).data.props.number, 20001);
    assert.equal((await point(t.master)).data.props.number, 30001);
  });

  it('gives 20 points drawn at once by one person 20 different numbers', async () => {
    const rs = await Promise.all(Array.from({ length: 20 }, () => point(t.eva)));
    const nums = rs.map((r) => r.data.props.number);
    assert.equal(new Set(nums).size, 20);
    assert.ok(nums.every((n) => n > 20001 && n < 30000));
  });

  it('restarts numbering per project but keeps the person\'s block', async () => {
    const other = (await t.master.post('/api/projects', { name: 'Iná ulica' })).data;
    const z = (await t.master.get(`/api/projects/${other.id}/layers`)).data[0].id;
    await fetch(`${inst.base}/api/projects/${other.id}/members`, { method: 'PUT', headers: { cookie: t.master.cookie, 'x-tp': '1', 'content-type': 'application/json' }, body: JSON.stringify({ userIds: t.users.filter((u) => u.role === 'worker').map((u) => u.id) }) });
    const jano = t.users.find((u) => u.username === 'jano').id;
    const a = (await t.master.post(`/api/projects/${other.id}/areas`, { name: 'Jano', color: '#3b82f6', polygon: [[P[0] - 1, P[1] - 1], [P[0] + 1, P[1] - 1], [P[0] + 1, P[1] + 1], [P[0] - 1, P[1] + 1]], workerId: jano })).data;
    const home = t.jano.area;
    t.jano.area = a.id;
    try { assert.equal((await point(t.jano, '618', z, other.id)).data.props.number, 10001); } finally { t.jano.area = home; }
  });

  it('gives the number of an undone latest point back, but leaves a gap for a deleted middle one', async () => {
    const a = (await point(t.jano)).data; // 10003
    assert.equal(a.props.number, 10003);
    assert.equal((await t.jano.post(`/api/projects/${t.project.id}/undo`, {})).status, 200);
    assert.equal((await point(t.jano)).data.props.number, 10003);
    const b = (await point(t.jano)).data; // 10004
    const c = (await point(t.jano)).data; // 10005
    assert.equal((await t.jano.del(`/api/entities/${b.id}`)).status, 200);
    assert.equal((await point(t.jano)).data.props.number, 10006);
    assert.equal(c.props.number, 10005);
  });

  it('validates geometry, layers and props', async () => {
    const post = (b) => t.jano.post(`/api/projects/${t.project.id}/entities`, b);
    assert.equal((await post({ layerId: zero, type: 'polyline', geometry: { v: [P], closed: false } })).status, 400);
    assert.equal((await post({ layerId: zero, type: 'line', geometry: { a: P, b: [NaN, 0, 0] } })).status, 400);
    assert.equal((await post({ layerId: zero, type: 'line', geometry: { a: P, b: [1e9, 0, 0] } })).status, 400);
    assert.equal((await post({ layerId: zero, type: 'circle', geometry: { c: P, r: 0 } })).status, 400);
    assert.equal((await post({ layerId: zero, type: 'arc', geometry: {} })).status, 400);
    assert.equal((await post({ layerId: 99999, type: 'point', geometry: { p: P }, props: { code: '1' } })).status, 400);
    assert.equal((await post({ layerId: zero, type: 'point', geometry: { p: P }, props: { code: 'x'.repeat(17) } })).status, 400);
    assert.equal((await post({ layerId: mine, type: 'line', geometry: { a: P, b: [P[0] + 1, P[1], P[2]] } })).status, 201);
    // Eva cannot draw on Jano's personal layer.
    assert.equal((await t.eva.post(`/api/projects/${t.project.id}/entities`, { layerId: mine, type: 'point', geometry: { p: P }, props: { code: '1' } })).status, 403);
  });

  it('shows a worker only their own drawing, masters everything, also live', async () => {
    const evaLive = await listen(inst, t.eva);
    const masterLive = await listen(inst, t.master);
    const a = (await point(t.jano, '999')).data;
    await settle();
    assert.ok(!(await ents(t.eva)).some((e) => e.authorId === a.authorId));
    assert.ok((await ents(t.jano)).some((e) => e.id === a.id));
    assert.ok((await ents(t.master)).some((e) => e.id === a.id));
    assert.ok(!evaLive.messages.some((m) => m.type === 'entity' && m.entity.id === a.id));
    assert.ok(masterLive.messages.some((m) => m.type === 'entity' && m.entity.id === a.id && m.entity.authorName === 'Jano'));
    assert.equal((await t.eva.del(`/api/entities/${a.id}`)).status, 404);
    evaLive.close(); masterLive.close();
  });

  it('undoes and redoes the user\'s own operations; a new operation clears redo', async () => {
    const c = await t.eva.post(`/api/projects/${t.project.id}/entities`, { layerId: zero, type: 'circle', geometry: { c: P, r: 2.5 } });
    assert.equal(c.status, 201);
    const u = await t.eva.post(`/api/projects/${t.project.id}/undo`, {});
    assert.equal(u.status, 200);
    assert.equal(u.data.entityId, c.data.id);
    assert.ok(!(await ents(t.eva)).some((e) => e.id === c.data.id));
    const r = await t.eva.post(`/api/projects/${t.project.id}/redo`, {});
    assert.equal(r.status, 200);
    assert.equal(r.data.entity.id, c.data.id);
    assert.ok((await ents(t.eva)).some((e) => e.id === c.data.id));
    await t.eva.post(`/api/projects/${t.project.id}/undo`, {});
    await point(t.eva);
    assert.equal((await t.eva.post(`/api/projects/${t.project.id}/redo`, {})).status, 409);
  });

  it('refuses to undo an object someone else changed since', async () => {
    const a = (await point(t.jano)).data;
    const moved = await t.master.patch(`/api/entities/${a.id}`, { geometry: { p: [P[0] + 1, P[1], P[2]] }, version: a.version });
    assert.equal(moved.status, 200, JSON.stringify(moved.data));
    assert.equal(moved.data.props.number, a.props.number); // the number cannot be changed by a PATCH
    const u = await t.jano.post(`/api/projects/${t.project.id}/undo`, {});
    assert.equal(u.status, 409);
    assert.match(u.data.error, /changed by someone else/);
    // The master's own undo puts the point back where it was.
    assert.equal((await t.master.post(`/api/projects/${t.project.id}/undo`, {})).status, 200);
    assert.deepEqual((await ents(t.jano)).find((e) => e.id === a.id).geometry.p, P);
  });

  it('refuses a change with a stale version and changes by other workers', async () => {
    const a = (await point(t.jano)).data;
    assert.equal((await t.jano.patch(`/api/entities/${a.id}`, { props: { code: '527' }, version: a.version })).status, 200);
    assert.equal((await t.jano.patch(`/api/entities/${a.id}`, { props: { code: '1' }, version: a.version })).status, 409);
    assert.equal((await t.eva.patch(`/api/entities/${a.id}`, { props: { code: '1' }, version: a.version + 1 })).status, 404);
  });

  it('refuses to bring back a deleted point whose number has been taken since', async () => {
    const a = (await point(t.jano)).data;
    await t.master.del(`/api/entities/${a.id}`);
    const again = (await point(t.jano)).data;
    assert.equal(again.props.number, a.props.number);
    const u = await t.master.post(`/api/projects/${t.project.id}/undo`, {});
    assert.equal(u.status, 409);
    assert.match(u.data.error, /number/);
  });

  it('says so when there is nothing to undo or redo', async () => {
    const other = (await t.master.post('/api/projects', { name: 'Prázdny' })).data;
    assert.equal((await t.master.post(`/api/projects/${other.id}/undo`, {})).status, 409);
    assert.equal((await t.master.post(`/api/projects/${other.id}/redo`, {})).status, 409);
  });
});
