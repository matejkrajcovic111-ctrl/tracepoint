// Work areas: polygons assigned to one worker, ready at once (no cut cloud: the viewer hides the outside), which
// scans their worker may read, and who sees which drawing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import WebSocket from 'ws';
import { client, lasBytes, startInstance, teamProject, waitFor, writeTinyOctree } from './helpers.js';

// The tiny scan: 30 points at x = -487500 … -487471 (1 m apart), y = -1212690, z = 255.
const X0 = -487500; const Y = -1212690;
const rect = (x1, x2) => [[X0 + x1, Y - 10], [X0 + x2, Y - 10], [X0 + x2, Y + 10], [X0 + x1, Y + 10]];

describe('work areas', () => {
  let inst; let t; let zero; let scanId;
  const pid = () => t.project.id;
  const inArea = (id) => ({ headers: { 'x-tp-area': String(id) } });

  let uploads = 0;
  async function upload() {
    const form = new FormData();
    // Each its own file: the same scan twice in a project is refused.
    form.append('files', new Blob([lasBytes()]), `ulica${++uploads}.las`);
    form.append('kind', 'slam');
    const s = (await t.master.post(`/api/projects/${pid()}/scans`, form)).data;
    await waitFor(async () => (await t.master.get(`/api/scans/${s.id}`)).data.status === 'ready', 5000);
    return s.id;
  }

  before(async () => {
    inst = await startInstance({ run: async (job) => { runs.push(job.out); writeTinyOctree(job.out); } });
    t = await teamProject(inst);
    zero = (await t.master.get(`/api/projects/${pid()}/layers`)).data[0].id;
    scanId = await upload();
  });
  after(() => inst.close());

  let north; let south; const runs = [];
  const ids = () => t.users.reduce((m, u) => ({ ...m, [u.username]: u.id }), {});

  it('a master draws an area for a worker; it is ready at once and nothing is built', async () => {
    const before = runs.length;
    const r = await t.master.post(`/api/projects/${pid()}/areas`, { name: 'North', polygon: rect(5, 15), color: '#3b82f6', workerId: ids().jano });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    north = r.data.id;
    assert.equal(r.data.workerName, 'Jano');
    assert.equal(inst.db.prepare('SELECT status FROM areas WHERE id = ?').get(north).status, 'ready'); // stored so too
    assert.equal(r.data.url, undefined);
    assert.deepEqual([r.data.minZ, r.data.maxZ], [255, 255]); // the heights of the scans it touches
    await new Promise((res) => setTimeout(res, 100));
    assert.equal(runs.length, before);
    assert.ok(!fs.existsSync(path.join(inst.cfg.projectsDir, String(pid()), 'areas')));
  });

  it('more than 200 corners is refused', async () => {
    const ring = Array.from({ length: 201 }, (_, i) => [X0 + 500 + Math.cos((i / 201) * 2 * Math.PI) * 5, Y + Math.sin((i / 201) * 2 * Math.PI) * 5]);
    const r = await t.master.post(`/api/projects/${pid()}/areas`, { name: 'Big', polygon: ring, color: '#3b82f6' });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /at most 200 corners/);
  });

  it('refuses an overlapping area, accepts a neighbour sharing the border', async () => {
    const bad = await t.master.post(`/api/projects/${pid()}/areas`, { name: 'X', polygon: rect(10, 20), color: '#22c55e', workerId: ids().eva });
    assert.equal(bad.status, 409);
    assert.match(bad.data.error, /North/);
    const r = await t.master.post(`/api/projects/${pid()}/areas`, { name: 'South', polygon: rect(15, 25), color: '#22c55e', workerId: ids().eva });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    south = r.data.id;
  });

  it('workers see only their own areas and the scans touching them; they cannot make areas', async () => {
    assert.deepEqual((await t.jano.get(`/api/projects/${pid()}/areas`)).data.map((a) => a.id), [north]);
    assert.deepEqual((await t.eva.get(`/api/projects/${pid()}/areas`)).data.map((a) => a.id), [south]);
    assert.equal((await t.master.get(`/api/projects/${pid()}/areas`)).data.length, 2);
    const list = (await t.jano.get(`/api/projects/${pid()}/scans`)).data;
    assert.deepEqual(list.map((s) => s.id), [scanId]);
    assert.equal((await t.jano.get(list[0].url.replace('metadata.json', 'octree.bin'), { raw: true })).status, 200);
    assert.equal((await t.jano.get(`/api/areas/${north}/rebuild`)).status, 404);
    // A worker reads the scan but not its conversion log, and cannot change it.
    const one = await t.jano.get(`/api/scans/${scanId}`);
    assert.equal(one.status, 200);
    assert.equal(one.data.log, undefined);
    assert.equal((await t.jano.patch(`/api/scans/${scanId}`, { name: 'x' })).status, 403);
    assert.equal((await t.jano.del(`/api/scans/${scanId}`)).status, 403);
    assert.equal((await t.jano.post(`/api/projects/${pid()}/areas`, { name: 'Mine', polygon: rect(30, 40), color: '#000000' })).status, 403);
  });

  it('drawing in an area: the worker sees their area and the master’s drawing that touches it', async () => {
    const line = (await t.master.post(`/api/projects/${pid()}/entities`, { layerId: zero, type: 'line', geometry: { a: [X0 - 5, Y, 255], b: [X0 + 10, Y, 255] } })).data;
    const far = (await t.master.post(`/api/projects/${pid()}/entities`, { layerId: zero, type: 'point', geometry: { p: [X0 + 100, Y, 255] } })).data;
    const mine = await t.jano.post(`/api/projects/${pid()}/entities`, { layerId: zero, type: 'point', geometry: { p: [X0 + 8, Y, 255] } }, inArea(north));
    assert.equal(mine.status, 201);
    assert.equal(mine.data.areaId, north);
    const seen = (await t.jano.get(`/api/projects/${pid()}/entities`, inArea(north))).data.map((e) => e.id);
    assert.ok(seen.includes(line.id) && seen.includes(mine.data.id) && !seen.includes(far.id), JSON.stringify(seen));
    const evaSees = (await t.eva.get(`/api/projects/${pid()}/entities`, inArea(south))).data.map((e) => e.id);
    assert.ok(!evaSees.includes(mine.data.id) && !evaSees.includes(line.id));
    const masterSees = (await t.master.get(`/api/projects/${pid()}/entities`, inArea(north))).data.map((e) => e.id);
    assert.ok(masterSees.includes(mine.data.id) && masterSees.includes(line.id) && !masterSees.includes(far.id));
    assert.equal((await t.jano.get(`/api/projects/${pid()}/entities`, inArea(south))).status, 404);
    // The worker cannot change the master's line.
    assert.equal((await t.jano.patch(`/api/entities/${line.id}`, { version: line.version, geometry: { a: [X0, Y, 255], b: [X0 + 1, Y, 255] } }, inArea(north))).status, 404);
  });

  it('a worker draws only inside their own area: anything reaching outside it is refused', async () => {
    const post = (geometry, type = 'point', o = inArea(north)) => t.jano.post(`/api/projects/${pid()}/entities`, { layerId: zero, type, geometry }, o);
    // North is x 5…15, y -10…+10 around Y.
    assert.equal((await post({ p: [X0 + 15, Y + 10, 255] })).status, 201, 'a corner of the area counts as inside');
    for (const [type, g] of [
      ['point', { p: [X0 + 16, Y, 255] }],
      ['line', { a: [X0 + 6, Y, 255], b: [X0 + 20, Y, 255] }],
      ['polyline', { v: [[X0 + 6, Y, 255], [X0 + 14, Y, 255], [X0 + 14, Y + 30, 255]], closed: false }],
      ['circle', { c: [X0 + 14, Y, 255], r: 3 }],
    ]) {
      const r = await post(g, type);
      assert.equal(r.status, 403, `${type} ${JSON.stringify(r.data)}`);
      assert.match(r.data.error, /inside your work area/);
    }
    // Without an area a worker draws nothing.
    assert.equal((await post({ p: [X0 + 8, Y, 255] }, 'point', {})).status, 403);
    // Moving an object out, or a batch with one object outside, is refused as a whole.
    const pt = (await post({ p: [X0 + 8, Y + 1, 255] })).data;
    assert.equal((await t.jano.patch(`/api/entities/${pt.id}`, { version: pt.version, geometry: { p: [X0 + 30, Y, 255] } }, inArea(north))).status, 403);
    assert.equal((await t.jano.post(`/api/projects/${pid()}/entities/update`, { items: [{ id: pt.id, version: pt.version, geometry: { p: [X0 + 30, Y, 255] } }] }, inArea(north))).status, 403);
    const before = (await t.jano.get(`/api/projects/${pid()}/entities`, inArea(north))).data.length;
    const batch = await t.jano.post(`/api/projects/${pid()}/entities/batch`, { items: [
      { layerId: zero, type: 'point', geometry: { p: [X0 + 9, Y, 255] } }, { layerId: zero, type: 'point', geometry: { p: [X0 + 40, Y, 255] } }] }, inArea(north));
    assert.equal(batch.status, 403);
    assert.equal((await t.jano.get(`/api/projects/${pid()}/entities`, inArea(north))).data.length, before);
    const apply = await t.jano.post(`/api/projects/${pid()}/entities/apply`, { create: [{ layerId: zero, type: 'point', geometry: { p: [X0 + 40, Y, 255] } }] }, inArea(north));
    assert.equal(apply.status, 403);
    // Changing only the code of an object stays allowed; the master draws anywhere.
    assert.equal((await t.jano.patch(`/api/entities/${pt.id}`, { version: pt.version, props: { code: '7' } }, inArea(north))).status, 200);
    assert.equal((await t.master.post(`/api/projects/${pid()}/entities`, { layerId: zero, type: 'point', geometry: { p: [X0 + 40, Y, 255] } }, inArea(north))).status, 201);
  });

  it('a worker works only in an area: the whole project’s drawing and export are refused', async () => {
    for (const url of ['entities', 'export.txt', 'export.dxf']) {
      const r = await t.jano.get(`/api/projects/${pid()}/${url}`);
      assert.equal(r.status, 403, url);
      assert.match(r.data.error, /work area/);
    }
    assert.equal((await t.jano.post(`/api/projects/${pid()}/export`, { format: 'txt' })).status, 403);
    assert.equal((await t.jano.get(`/api/projects/${pid()}/export.txt`, inArea(north))).status, 200);
    assert.equal((await t.master.get(`/api/projects/${pid()}/entities`)).status, 200);
  });

  it('a new scan over an area tells its worker (area-status → area-changed); there is no rebuild', async () => {
    const before = inst.events.length;
    const second = await upload();
    await waitFor(() => inst.events.slice(before).some((e) => e.type === 'area-status' && e.areaId === north), 3000);
    assert.deepEqual((await t.jano.get(`/api/projects/${pid()}/scans`)).data.map((s) => s.id).sort(), [scanId, second].sort());
    assert.equal((await t.master.post(`/api/areas/${north}/rebuild`, {})).status, 404);
  });

  it("restoring a scan from the bin tells the worker of an area it touches (area-changed)", async () => {
    assert.equal((await t.master.del(`/api/scans/${scanId}`)).status, 200);
    const item = (await t.master.get('/api/trash')).data.items.find((i) => i.kind === 'scan' && i.scanId === scanId);
    const ws = new WebSocket(`${inst.base.replace('http', 'ws')}/ws`, { headers: { cookie: t.jano.cookie } });
    const got = [];
    ws.on('message', (d) => got.push(JSON.parse(String(d))));
    await new Promise((ok, no) => { ws.once('open', ok); ws.once('error', no); });
    try {
      assert.equal((await t.master.post(`/api/trash/${item.id}/restore`, {})).status, 200);
      await waitFor(() => got.some((m) => m.type === 'area-changed' && m.areaId === north), 2000);
    } finally { ws.close(); }
    assert.deepEqual((await t.jano.get(`/api/projects/${pid()}/scans`)).data.map((s) => s.id).includes(scanId), true);
  });

  it('reassigning makes the new worker a project member; renaming and recolouring', async () => {
    await t.master.post('/api/users', { username: 'fero', displayName: 'Fero', password: 'worker-pass-1' });
    const fero = (await t.master.get('/api/users')).data.find((u) => u.username === 'fero');
    const r = await t.master.patch(`/api/areas/${south}`, { workerId: fero.id, name: 'Juh', color: '#f97316' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual([r.data.name, r.data.color, r.data.workerName], ['Juh', '#f97316', 'Fero']);
    const members = (await t.master.get(`/api/projects/${pid()}/members`)).data;
    assert.ok(JSON.stringify(members).includes(String(fero.id)));
    assert.equal((await t.master.patch(`/api/areas/${south}`, { color: 'blue' })).status, 400);
  });

  it("an area's new worker may change everything drawn in it; the old worker no longer may", async () => {
    const zeroLayer = zero;
    const old = (await t.jano.post(`/api/projects/${pid()}/entities`, { layerId: zeroLayer, type: 'line', geometry: { a: [X0 + 6, Y, 255], b: [X0 + 9, Y, 255] } }, inArea(north))).data;
    const whole = (await t.master.post(`/api/projects/${pid()}/entities`, { layerId: zeroLayer, type: 'point', geometry: { p: [X0 + 7, Y, 255] } })).data;
    assert.equal((await t.master.patch(`/api/areas/${north}`, { workerId: ids().eva })).status, 200);
    // Jano's latest step drew that line; the area is Eva's now, so Jano cannot undo it away.
    const undo = await t.jano.post(`/api/projects/${pid()}/undo`, {});
    assert.equal(undo.status, 409);
    assert.match(undo.data.error, /someone else's area/);
    const moved = await t.eva.patch(`/api/entities/${old.id}`, { version: old.version, geometry: { a: [X0 + 6, Y, 255], b: [X0 + 10, Y, 255] } }, inArea(north));
    assert.equal(moved.status, 200, JSON.stringify(moved.data));
    assert.equal(moved.data.areaId, north);
    assert.equal((await t.eva.post(`/api/projects/${pid()}/entities/delete`, { ids: [old.id] }, inArea(north))).status, 200);
    // The old worker lost the area; the master's whole-project drawing stays the master's.
    assert.equal((await t.jano.patch(`/api/entities/${whole.id}`, { version: whole.version, geometry: { p: [X0 + 8, Y, 255] } })).status, 404);
    assert.equal((await t.eva.patch(`/api/entities/${whole.id}`, { version: whole.version, geometry: { p: [X0 + 8, Y, 255] } }, inArea(north))).status, 404);
    // Without an area open a worker draws nothing (they draw only inside their own areas).
    assert.equal((await t.jano.post(`/api/projects/${pid()}/entities`, { layerId: zeroLayer, type: 'point', geometry: { p: [X0 + 30, Y, 255] } })).status, 403);
    const stillJano = (await t.eva.post(`/api/projects/${pid()}/entities`, { layerId: zeroLayer, type: 'point', geometry: { p: [X0 + 9, Y, 255] } }, inArea(north))).data;
    assert.ok(stillJano.id);
    const evaPoint = await t.eva.patch(`/api/entities/${stillJano.id}`, { version: stillJano.version, geometry: { p: [X0 + 9.5, Y, 255] } }, inArea(north));
    assert.equal(evaPoint.status, 200);
    // Jano's earlier point in North (from the drawing test) is Eva's to change now, and no longer Jano's.
    const janoOld = (await t.master.get(`/api/projects/${pid()}/entities`)).data.find((e) => e.areaId === north && e.authorId === ids().jano && e.type === 'point');
    assert.ok(janoOld);
    assert.equal((await t.jano.patch(`/api/entities/${janoOld.id}`, { version: janoOld.version, geometry: { p: [X0 + 8.2, Y, 255] } })).status, 404);
    assert.equal((await t.eva.patch(`/api/entities/${janoOld.id}`, { version: janoOld.version, geometry: { p: [X0 + 8.2, Y, 255] } }, inArea(north))).status, 200);
  });

  it('one worker may have several areas, and draws in each', async () => {
    assert.equal((await t.master.patch(`/api/areas/${north}`, { workerId: ids().jano })).status, 200);
    assert.equal((await t.master.patch(`/api/areas/${south}`, { workerId: ids().jano })).status, 200);
    assert.deepEqual((await t.jano.get(`/api/projects/${pid()}/areas`)).data.map((a) => a.id).sort(), [north, south].sort());
    for (const id of [north, south]) {
      const r = await t.jano.post(`/api/projects/${pid()}/entities`, { layerId: zero, type: 'point', geometry: { p: [X0 + (id === north ? 11 : 21), Y, 255] } }, inArea(id));
      assert.equal(r.status, 201);
      assert.equal(r.data.areaId, id);
    }
  });

  it('deleting an area keeps its drawing in the project', async () => {
    assert.equal((await t.master.del(`/api/areas/${north}`)).status, 200);
    const all = (await t.master.get(`/api/projects/${pid()}/entities`)).data;
    assert.ok(all.some((e) => e.areaId === null && e.type === 'point' && Math.round(e.geometry.p[0] - X0) === 8));
    assert.equal(scanId > 0, true);
  });

  it('a worker whose area touches no scan gets no scans, and cannot read any', async () => {
    const fero = (await t.master.get('/api/users')).data.find((u) => u.username === 'fero');
    const r = await t.master.post(`/api/projects/${pid()}/areas`, { name: 'Far', polygon: rect(1000, 1010), color: '#a855f7', workerId: fero.id });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.minZ, null);
    const c = client(inst.base);
    await c.post('/api/login', { username: 'fero', password: 'worker-pass-1' });
    const far = (await c.get(`/api/projects/${pid()}/areas`)).data.find((a) => a.name === 'Far');
    assert.ok(far);
    assert.deepEqual((await c.get(`/api/projects/${pid()}/scans`)).data, []);
    assert.equal((await c.get(`/data/scans/${scanId}/metadata.json`, { raw: true })).status, 404);
  });
});
