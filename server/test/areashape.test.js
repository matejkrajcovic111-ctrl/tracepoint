// Editing work areas: new outlines for several areas saved together (all or nothing), and drawing that an area no
// longer touches goes to the area now covering it, or to the whole project.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import WebSocket from 'ws';
import { startInstance, teamProject, waitFor } from './helpers.js';

const X = -487500; const Y = -1212690;
const rect = (x1, x2) => [[X + x1, Y - 10], [X + x2, Y - 10], [X + x2, Y + 10], [X + x1, Y + 10]];

describe('editing work areas', () => {
  let inst; let t; let zero; let north; let south; let third;
  const pid = () => t.project.id;
  const shape = (who, areas) => who.post(`/api/projects/${pid()}/areas/shape`, { areas });
  const outline = async (id) => (await t.master.get(`/api/projects/${pid()}/areas`)).data.find((a) => a.id === id).polygon;
  const owner = (id) => inst.db.prepare('SELECT area_id FROM entities WHERE id = ?').get(id).area_id;
  const point = (who, area, x) => who.post(`/api/projects/${pid()}/entities`, { layerId: zero, type: 'point', geometry: { p: [X + x, Y, 1] } },
    { headers: { 'x-tp-area': String(area) } }).then((r) => { assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data.id; });

  before(async () => {
    inst = await startInstance();
    t = await teamProject(inst, 'Tvar');
    zero = (await t.master.get(`/api/projects/${pid()}/layers`)).data[0].id;
    const uid = (u) => t.users.find((x) => x.username === u).id;
    const make = async (name, poly, u) => (await t.master.post(`/api/projects/${pid()}/areas`, { name, polygon: poly, color: '#3b82f6', workerId: u ? uid(u) : null })).data.id;
    north = await make('North', rect(5, 15), 'jano');
    south = await make('South', rect(15, 25), 'eva');
    third = await make('Third', rect(40, 50), null);
  });
  after(() => inst.close());

  it('moving the shared border saves both areas; drawing cut off goes to the neighbour, the rest stays', async () => {
    const stays = await point(t.eva, south, 20);
    const crossing = (await t.eva.post(`/api/projects/${pid()}/entities`, { layerId: zero, type: 'line',
      geometry: { a: [X + 16, Y + 5, 1], b: [X + 22, Y + 5, 1] } }, { headers: { 'x-tp-area': String(south) } })).data.id;
    const cut = await point(t.eva, south, 16);
    const keep = await point(t.jano, north, 7);
    const r = await shape(t.master, [{ id: north, polygon: rect(5, 18) }, { id: south, polygon: rect(18, 25) }]);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.map((a) => a.id).sort(), [north, south].sort());
    assert.deepEqual(await outline(north), rect(5, 18));
    assert.deepEqual(await outline(south), rect(18, 25));
    assert.equal(owner(cut), north, 'wholly in North now');
    assert.equal(owner(stays), south);
    assert.equal(owner(crossing), south, 'still touching South: stays');
    assert.equal(owner(keep), north);
    // The new worker may change it; the old one may not.
    assert.equal((await t.jano.patch(`/api/entities/${cut}`, { version: 1, props: { code: '5' } }, { headers: { 'x-tp-area': String(north) } })).status, 200);
  });

  it('drawing no area covers any more goes to the whole project', async () => {
    const far = await point(t.eva, south, 24);
    const r = await shape(t.master, [{ id: south, polygon: rect(18, 22) }]);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(owner(far), null);
  });

  it('an unchanged area that gains drawing is announced (area-changed) to its worker', async () => {
    // North 5–18, South 18–22 now. A line of North's crossing into South; North shrinks away from it.
    const line = (await t.master.post(`/api/projects/${pid()}/entities`, { layerId: zero, type: 'line',
      geometry: { a: [X + 16, Y, 1], b: [X + 20, Y, 1] } })).data.id;
    inst.db.prepare('UPDATE entities SET area_id = ? WHERE id = ?').run(north, line);
    const ws = new WebSocket(`${inst.base.replace('http', 'ws')}/ws`, { headers: { cookie: t.eva.cookie } });
    const got = [];
    ws.on('message', (d) => got.push(JSON.parse(String(d))));
    await new Promise((ok, no) => { ws.once('open', ok); ws.once('error', no); });
    try {
      assert.equal((await shape(t.master, [{ id: north, polygon: rect(5, 15) }])).status, 200);
      assert.equal(owner(line), south);
      await waitFor(() => got.some((m) => m.type === 'area-changed' && m.areaId === south), 2000);
    } finally { ws.close(); }
  });

  it('refuses an overlap, too many corners, a worker, another project’s area — and changes nothing', async () => {
    const before = await outline(north);
    const bad = await shape(t.master, [{ id: north, polygon: rect(5, 41) }]);
    assert.equal(bad.status, 409);
    assert.match(bad.data.error, /Third|South/);
    const ring = Array.from({ length: 201 }, (_, i) => [X + 30 + Math.cos((i / 201) * 2 * Math.PI) * 3, Y + Math.sin((i / 201) * 2 * Math.PI) * 3]);
    assert.equal((await shape(t.master, [{ id: north, polygon: ring }])).status, 400);
    assert.equal((await shape(t.jano, [{ id: north, polygon: rect(5, 16) }])).status, 403);
    assert.equal((await shape(t.master, [{ id: 99999, polygon: rect(5, 16) }])).status, 404);
    assert.equal((await shape(t.master, [])).status, 400);
    // Two changed areas overlapping each other are refused together.
    assert.equal((await shape(t.master, [{ id: north, polygon: rect(5, 20) }, { id: south, polygon: rect(19, 22) }])).status, 409);
    assert.deepEqual(await outline(north), before);
  });
});
