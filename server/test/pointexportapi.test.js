// Point cloud export through the API: start a job, follow it, download the LAS.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { lasBytes, readLas, startInstance, teamProject, waitFor, writeTinyOctree } from './helpers.js';

describe('point cloud export API', () => {
  let inst; let t; const scans = [];
  const start = (who, b) => who.post(`/api/projects/${t.project.id}/points-export`, b);
  const finish = (who, id) => waitFor(async () => {
    const j = (await who.get(`/api/points-exports/${id}`)).data;
    return j.state === 'ready' || j.state === 'failed' ? j : null;
  }, 5000);
  const download = async (who, id) => {
    const res = await who.get(`/api/points-exports/${id}/file`, { raw: true });
    assert.equal(res.status, 200);
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tp-dl-')), 'x.las');
    fs.writeFileSync(f, Buffer.from(await res.arrayBuffer()));
    return { las: readLas(f), disposition: res.headers.get('content-disposition') };
  };
  before(async () => {
    inst = await startInstance({ run: async ({ out, onLine }) => { onLine('converting…'); writeTinyOctree(out); } });
    t = await teamProject(inst, 'Export');
    for (let i = 0; i < 2; i++) {
      const form = new FormData();
      form.append('files', new Blob([lasBytes()]), `s${i}.las`);
      const s = (await t.master.post(`/api/projects/${t.project.id}/scans`, form)).data;
      await waitFor(async () => (await t.master.get(`/api/scans/${s.id}`)).data.status === 'ready', 5000);
      scans.push(s.id);
    }
  });
  after(() => inst.close());

  it('exports one scan as LAS, full resolution, national grid', async () => {
    const r = await start(t.master, { format: 'las', source: 'scans', scanIds: [scans[0]] });
    assert.equal(r.status, 202, JSON.stringify(r.data));
    const j = await finish(t.master, r.data.id);
    assert.equal(j.state, 'ready', j.error);
    assert.equal(j.points, 30);
    const { las, disposition } = await download(t.master, j.id);
    assert.equal(las.n, 30);
    assert.ok(Math.abs(las.pts[5].xyz[0] - -487495) < 1e-6);
    assert.match(disposition, /Export-s0-\d{4}-\d\d-\d\d\.las/);
    // Listed for its author only, and only theirs to download.
    assert.ok((await t.master.get(`/api/projects/${t.project.id}/points-exports`)).data.some((x) => x.id === j.id));
    assert.equal((await t.jano.get(`/api/points-exports/${j.id}/file`, { raw: true })).status, 404);
  });

  it('merges scans, cuts with the box, keeps the chosen classes', async () => {
    let j = await finish(t.master, (await start(t.master, { format: 'las', source: 'scans', scanIds: scans })).data.id);
    assert.equal(j.points, 60);
    // The box: x -487495.5 … -487489.5 (6 points per scan), y and z around the line.
    const box = { center: [-487492.5, -1212690, 255], size: [6, 2, 2], yaw: 0 };
    j = await finish(t.master, (await start(t.master, { format: 'las', source: 'box', box })).data.id);
    assert.equal(j.points, 12);
    // The tiny octree's points are ground (2): only vegetation chosen leaves nothing, and says so.
    j = await finish(t.master, (await start(t.master, { format: 'las', source: 'scans', scanIds: [scans[0]], classes: [3, 4, 5] })).data.id);
    assert.equal(j.state, 'failed');
    assert.match(j.error, /No points/);
  });

  it('lets a worker export their work area only', async () => {
    const users = (await t.master.get('/api/users')).data;
    const a = await t.master.post(`/api/projects/${t.project.id}/areas`, { name: 'Úsek', color: '#3b82f6',
      polygon: [[-487490.5, -1212691], [-487479.5, -1212691], [-487479.5, -1212689], [-487490.5, -1212689]],
      workerId: users.find((w) => w.username === 'jano').id });
    assert.equal(a.status, 201, JSON.stringify(a.data));
    assert.equal((await start(t.jano, { format: 'las', source: 'scans', scanIds: scans })).status, 403);
    assert.equal((await start(t.eva, { format: 'las', source: 'area', areaId: a.data.id })).status, 404);
    const r = await start(t.jano, { format: 'las', source: 'area', areaId: a.data.id });
    assert.equal(r.status, 202, JSON.stringify(r.data));
    const j = await finish(t.jano, r.data.id);
    assert.equal(j.points, 22); // x -487490 … -487480 in both scans
    const { las } = await download(t.jano, j.id);
    assert.ok(las.pts.every((p) => p.xyz[0] >= -487490.5 && p.xyz[0] <= -487479.5));
  });

  it('refuses unclear requests', async () => {
    assert.equal((await start(t.master, { format: 'e57', source: 'scans', scanIds: scans })).status, 400);
    assert.equal((await start(t.master, { format: 'las', source: 'scans' })).status, 400);
    assert.equal((await start(t.master, { format: 'las', source: 'scans', scanIds: [99999] })).status, 400);
    assert.equal((await start(t.master, { format: 'las', source: 'box', box: { center: [0, 0, 0], size: [1, 1, 1], yaw: 0 } })).status, 409);
  });
});
