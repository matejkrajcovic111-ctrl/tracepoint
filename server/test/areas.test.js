// Work areas (build step 5): polygons assigned to one worker, their own cut cloud, and who sees which drawing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fakeRun, lasBytes, readLas, startInstance, teamProject, waitFor, writeTinyOctree } from './helpers.js';

// The tiny scan: 30 points at x = -487500 … -487471 (1 m apart), y = -1212690, z = 255.
const X0 = -487500; const Y = -1212690;
const rect = (x1, x2) => [[X0 + x1, Y - 10], [X0 + x2, Y - 10], [X0 + x2, Y + 10], [X0 + x1, Y + 10]];

describe('work areas', () => {
  let inst; let t; let zero; let scanId; const areaRuns = [];
  const pid = () => t.project.id;
  const area = (id) => t.master.get(`/api/projects/${pid()}/areas`).then((r) => r.data.find((a) => a.id === id));
  const ready = (id) => waitFor(async () => { const a = await area(id); return a && a.status !== 'queued' && a.status !== 'building' && a; }, 5000);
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
    inst = await startInstance({
      run: async (job) => {
        if (job.out.includes(`${path.sep}areas${path.sep}`)) {
          areaRuns.push(job.files.map((f) => ({ file: f, ...readLas(f) })));
          job.onLine('[ 40%, 1s], [INDEXING: 10%, duration: 1s, throughput: 1MP/s][RAM: 1GB (highest 1GB), CPU: 50%]');
          job.onLine('[100%, 2s], [INDEXING: 100%, duration: 2s, throughput: 1MP/s][RAM: 1GB (highest 1GB), CPU: 50%]');
          return fakeRun({ points: job.files.reduce((n, f) => n + readLas(f).n, 0) })(job);
        }
        writeTinyOctree(job.out);
      },
    });
    t = await teamProject(inst);
    zero = (await t.master.get(`/api/projects/${pid()}/layers`)).data[0].id;
    scanId = await upload();
  });
  after(() => inst.close());

  let north; let south;
  const ids = () => t.users.reduce((m, u) => ({ ...m, [u.username]: u.id }), {});

  it('a master draws an area for a worker; its cloud is cut exactly on the polygon', async () => {
    const r = await t.master.post(`/api/projects/${pid()}/areas`, { name: 'North', polygon: rect(5, 15), color: '#3b82f6', workerId: ids().jano });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    north = r.data.id;
    const a = await ready(north);
    assert.equal(a.status, 'ready', a.error);
    assert.equal(a.workerName, 'Jano');
    assert.equal(a.url, `/data/areas/${north}/v${a.builtAt.replace(/\D/g, '')}/metadata.json`);
    assert.equal((await t.jano.get(a.url.replace('/metadata.json', '/octree.bin'), { raw: true })).status, 200);
    const pts = areaRuns.at(-1).flatMap((l) => l.pts);
    const xs = pts.map((p) => Math.round(p.xyz[0] - X0)).sort((x, y) => x - y);
    assert.deepEqual(xs, [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]); // border points included, nothing beyond
    // Live progress: one overall percentage, cutting then building, ending at 100.
    const prog = inst.events.filter((e) => e.areaId === north && e.type === 'area-log' && e.progress).map((e) => e.progress);
    assert.ok(prog.some((p) => p.stage === 'cutting'), JSON.stringify(prog));
    assert.ok(prog.some((p) => p.stage === 'converting'));
    assert.ok(prog.every((p, i) => i === 0 || p.percent >= prog[i - 1].percent), 'never goes back');
    assert.equal(prog.at(-1).percent, 100);
    assert.equal(a.progress, null); // a ready area has no progress
  });

  it('refuses an overlapping area, accepts a neighbour sharing the border', async () => {
    const bad = await t.master.post(`/api/projects/${pid()}/areas`, { name: 'X', polygon: rect(10, 20), color: '#22c55e', workerId: ids().eva });
    assert.equal(bad.status, 409);
    assert.match(bad.data.error, /North/);
    const r = await t.master.post(`/api/projects/${pid()}/areas`, { name: 'South', polygon: rect(15, 25), color: '#22c55e', workerId: ids().eva });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    south = r.data.id;
    assert.equal((await ready(south)).status, 'ready');
  });

  it('workers see only their own areas and clouds; they cannot make areas', async () => {
    assert.deepEqual((await t.jano.get(`/api/projects/${pid()}/areas`)).data.map((a) => a.id), [north]);
    assert.deepEqual((await t.eva.get(`/api/projects/${pid()}/areas`)).data.map((a) => a.id), [south]);
    assert.equal((await t.master.get(`/api/projects/${pid()}/areas`)).data.length, 2);
    assert.equal((await t.jano.get(`/data/areas/${north}/metadata.json`)).status, 200);
    assert.equal((await t.eva.get(`/data/areas/${north}/metadata.json`)).status, 404);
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

  it('a new scan over an area marks it "needs rebuilding"; the rebuild clears it', async () => {
    await upload();
    assert.equal((await area(north)).needsRebuild, true);
    assert.equal((await t.jano.post(`/api/areas/${north}/rebuild`, {})).status, 403);
    assert.equal((await t.master.post(`/api/areas/${north}/rebuild`, {})).status, 202);
    const a = await ready(north);
    assert.equal(a.needsRebuild, false);
    // LAS parts of both scans (several workers per scan, parallel.js)
    assert.equal(new Set(areaRuns.at(-1).map((l) => path.basename(l.file).match(/^scan-(\d+)-/)?.[1])).size, 2, areaRuns.at(-1).map((l) => l.file).join());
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
    const mine = (await t.jano.post(`/api/projects/${pid()}/entities`, { layerId: zeroLayer, type: 'point', geometry: { p: [X0 + 30, Y, 255] } })).data;
    const stillJano = (await t.eva.post(`/api/projects/${pid()}/entities`, { layerId: zeroLayer, type: 'point', geometry: { p: [X0 + 9, Y, 255] } }, inArea(north))).data;
    assert.ok(mine.id && stillJano.id);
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

  it('deleting an area removes its cloud; its drawing stays in the project', async () => {
    const dir = path.join(inst.cfg.projectsDir, String(pid()), 'areas', String(north));
    assert.ok(fs.existsSync(dir));
    assert.equal((await t.master.del(`/api/areas/${north}`)).status, 200);
    assert.ok(!fs.existsSync(dir));
    const all = (await t.master.get(`/api/projects/${pid()}/entities`)).data;
    assert.ok(all.some((e) => e.areaId === null && e.type === 'point' && Math.round(e.geometry.p[0] - X0) === 8));
    assert.equal(scanId > 0, true);
  });
});
