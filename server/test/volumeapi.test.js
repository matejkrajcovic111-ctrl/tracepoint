// Volume and Area through the API: anyone who sees the project measures over its ready scans; nothing is stored.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { lasBytes, startInstance, teamProject, waitFor, writeTinyOctree } from './helpers.js';

describe('volume and area API', () => {
  let inst; let t; let scan;
  // Around the tiny scan: 30 points on a line at y = -1212690, z = 255, x from -487500 to -487471.
  const around = [[-487501, -1212691, 255], [-487470, -1212691, 255], [-487470, -1212689, 255], [-487501, -1212689, 255]];
  const ask = (who, b) => who.post(`/api/projects/${t.project.id}/quantity`, b);
  before(async () => {
    inst = await startInstance({ run: async ({ out, onLine }) => { onLine('converting…'); writeTinyOctree(out); } });
    t = await teamProject(inst, 'Volume');
    const form = new FormData();
    form.append('files', new Blob([lasBytes()]), 's.las');
    scan = (await t.master.post(`/api/projects/${t.project.id}/scans`, form)).data.id;
    await waitFor(async () => (await t.master.get(`/api/scans/${scan}`)).data.status === 'ready', 5000);
  });
  after(() => inst.close());

  it('a worker measures over the scans shown: every point under the outline counts', async () => {
    const r = await ask(t.jano, { outline: around, scanIds: [scan] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.points, 30);
    assert.ok(Math.abs(r.data.area - 62) < 1, JSON.stringify({ ...r.data, highlight: undefined }));
  });

  it('only the classes shown count', async () => {
    assert.equal((await ask(t.jano, { outline: around, scanIds: [scan], classes: [2] })).data.points, 0);
  });

  it('an outline away from the scans: no points', async () => {
    const away = around.map(([x, y, z]) => [x + 500, y, z]);
    assert.equal((await ask(t.master, { outline: away, scanIds: [scan] })).data.points, 0);
  });

  it('refuses a bad outline or a scan of another project', async () => {
    assert.equal((await ask(t.master, { outline: around.slice(0, 2), scanIds: [scan] })).status, 400);
    assert.equal((await ask(t.master, { outline: around, scanIds: [scan + 999] })).status, 400);
  });
});

describe('contours API', () => {
  let inst; let t; let scan;
  const around = [[-487501, -1212691, 255], [-487470, -1212691, 255], [-487470, -1212689, 255], [-487501, -1212689, 255]];
  before(async () => {
    inst = await startInstance({ run: async ({ out, onLine }) => { onLine('converting…'); writeTinyOctree(out); } });
    t = await teamProject(inst, 'Contours');
    const form = new FormData();
    form.append('files', new Blob([lasBytes()]), 's.las');
    scan = (await t.master.post(`/api/projects/${t.project.id}/scans`, form)).data.id;
    await waitFor(async () => (await t.master.get(`/api/scans/${scan}`)).data.status === 'ready', 5000);
  });
  after(() => inst.close());

  it('a scan not classified has no ground to draw on (says so); refuses a bad interval', async () => {
    const r = await t.jano.post(`/api/projects/${t.project.id}/contours`, { outline: around, scanIds: [scan], interval: 0.5 });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.lines, []);
    assert.equal(r.data.noGround, true);
    assert.equal((await t.jano.post(`/api/projects/${t.project.id}/contours`, { outline: around, scanIds: [scan], interval: -1 })).status, 400);
  });
});
