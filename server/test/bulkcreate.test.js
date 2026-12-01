// Creating many objects at once (DXF import, pasting): each one used to search the author's points for the next
// number and clear their redo list, so the work grew with the square of the count; 25 000 objects held the whole
// server for nearly 3 minutes. Now it grows in step with the count.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import WebSocket from 'ws';
import { BIG } from '../routes/entities.js';
import { startInstance, teamProject } from './helpers.js';

const X0 = -487500, Y0 = -1212700;

function dxf(lines, points) {
  const s = ['0', 'SECTION', '2', 'ENTITIES'];
  for (let i = 0; i < lines; i++) {
    const x = X0 + (i % 100) * 0.5, y = Y0 + Math.floor(i / 100) * 0.5;
    s.push('0', 'LWPOLYLINE', '8', 'Budovy', '90', '3', '70', '0', '10', String(x), '20', String(y), '10', String(x + 0.3), '20', String(y), '10', String(x + 0.3), '20', String(y + 0.3));
  }
  for (let i = 0; i < points; i++) s.push('0', 'POINT', '8', 'Body', '10', String(X0 + i * 0.01), '20', String(Y0 - 1), '30', '250');
  s.push('0', 'ENDSEC', '0', 'EOF');
  return s.join('\r\n');
}

describe('creating many objects at once', () => {
  let inst; let t;
  const importDxf = (text) => {
    const f = new FormData();
    f.append('file', new Blob([text]), 'plan.dxf');
    f.append('layerMode', 'keep');
    return t.master.post(`/api/projects/${t.project.id}/import`, f);
  };
  before(async () => { inst = await startInstance(); t = await teamProject(inst); });
  after(() => inst.close());

  it('10 000 objects in a few seconds (it took 22 s, and grew with the square of the count)', async () => {
    const start = performance.now();
    const r = await importDxf(dxf(8000, 2000));
    const ms = performance.now() - start;
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.created, 10_000);
    assert.ok(ms < 8000, `${Math.round(ms)} ms`);
  });

  it('points without a number get the next ones of the author, one after another, also in the next import', async () => {
    await importDxf(dxf(0, 3));
    const ents = (await t.master.get(`/api/projects/${t.project.id}/entities`)).data;
    const nums = ents.filter((e) => e.type === 'point').map((e) => e.props.number).sort((a, b) => a - b);
    assert.equal(nums.length, 2003);
    assert.equal(new Set(nums).size, nums.length, 'no number twice');
    for (let i = 1; i < nums.length; i++) assert.equal(nums[i], nums[i - 1] + 1, `consecutive at ${i}`);
  });

  it('the whole import is one undo step, and undo removes every object', async () => {
    const before = (await t.master.get(`/api/projects/${t.project.id}/entities`)).data.length;
    await importDxf(dxf(50, 5));
    const u = await t.master.post(`/api/projects/${t.project.id}/undo`, {});
    assert.equal(u.status, 200, JSON.stringify(u.data));
    assert.equal((await t.master.get(`/api/projects/${t.project.id}/entities`)).data.length, before);
  });

  it(`a batch of more than ${BIG} objects (create, change, delete) is one "reload the drawing" message, not one per object`, async () => {
    const ws = new WebSocket(`${inst.base.replace('http', 'ws')}/ws`, { headers: { cookie: t.master.cookie } });
    const got = [];
    ws.on('message', (d) => got.push(JSON.parse(String(d))));
    await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
    const layerId = (await t.master.get(`/api/projects/${t.project.id}/layers`)).data[0].id;
    const n = BIG + 50;
    const items = Array.from({ length: n }, (_, i) => ({ layerId, type: 'line', geometry: { a: [X0 + i, Y0, 250], b: [X0 + i, Y0 + 1, 250] }, props: {} }));
    const made = await t.master.post(`/api/projects/${t.project.id}/entities/batch`, { items });
    assert.equal(made.status, 201, JSON.stringify(made.data).slice(0, 300));
    const changed = await t.master.post(`/api/projects/${t.project.id}/entities/update`, {
      items: made.data.map((e) => ({ id: e.id, version: e.version, props: { code: '7' } })),
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.data).slice(0, 300));
    const gone = await t.master.post(`/api/projects/${t.project.id}/entities/delete`, { ids: made.data.map((e) => e.id) });
    assert.equal(gone.status, 200);
    await new Promise((r) => setTimeout(r, 200));
    ws.close();
    const perObject = got.filter((m) => m.type === 'entity' || m.type === 'entity-deleted');
    assert.equal(perObject.length, 0, `${perObject.length} messages one by one`);
    assert.equal(got.filter((m) => m.type === 'entities-reload').length, 3);
  });
});
