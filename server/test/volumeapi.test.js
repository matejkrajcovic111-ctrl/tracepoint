// Volume and Area through the API: anyone who sees the project measures over its ready scans; nothing is stored.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { O, writePointsOctree } from './denoise.test.js';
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
  // The first upload is a cone 3 m high classified ground (2); the second the same, never classified (0).
  let inst; let t; let ground; let bare; let layers; let uploads = 0;
  const cone = (cls) => {
    const pts = [];
    for (let x = 0.025; x < 14; x += 0.06) for (let y = 0.025; y < 14; y += 0.06) {
      pts.push([O[0] + x, O[1] + y, O[2] + Math.max(0, 3 * (1 - Math.hypot(x - 7, y - 7) / 5)), cls]);
    }
    return pts;
  };
  const url = () => `/api/projects/${t.project.id}/contours`;
  const contours = async () => (await t.master.get(`/api/projects/${t.project.id}/entities`)).data.filter((e) => typeof e.props?.contour === 'number');
  before(async () => {
    inst = await startInstance({ run: async ({ out }) => { writePointsOctree(out, cone(uploads++ === 0 ? 2 : 0)); } });
    t = await teamProject(inst, 'Contours');
    const up = async (name) => {
      const form = new FormData();
      form.append('files', new Blob([lasBytes()]), name);
      const made = await t.master.post(`/api/projects/${t.project.id}/scans`, form);
      if (made.status !== 201) throw new Error(JSON.stringify(made.data));
      const id = made.data.id;
      await waitFor(async () => { const s = (await t.master.get(`/api/scans/${id}`)).data; if (s.status === "error") throw new Error(s.error); return s.status === "ready"; }, 15000);
      return id;
    };
    ground = await up('ground.las');
    bare = await up('bare.las');
    const mk = async (name) => { const l = await t.master.post(`/api/projects/${t.project.id}/layers`, { name }); if (l.status !== 201) throw new Error(JSON.stringify(l.data)); return l.data.id; };
    layers = { basic: await mk('VRSTEVNICE'), index: await mk('VRSTEVNICE_HLAVNE') };
  });
  after(() => inst.close());

  it('a master draws them over the ground of whole scans, straight into the drawing (index lines on their layer)', async () => {
    const r = await t.master.post(url(), { scanIds: [ground], interval: 1, every: 2, layers });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.ok(r.data.created >= 2, JSON.stringify(r.data));
    const got = await contours();
    assert.equal(got.length, r.data.created);
    const heights = [...new Set(got.map((e) => Math.round((e.props.contour - O[2]) * 1000) / 1000))].sort();
    assert.deepEqual(heights, [1, 2]);
    for (const e of got) assert.equal(e.layerId, Math.round(e.props.contour - O[2]) % 2 === 0 ? layers.index : layers.basic);
  });

  it('drawing them again replaces the earlier ones; one undo brings the earlier ones back', async () => {
    const before = await contours();
    const r = await t.master.post(url(), { scanIds: [ground], interval: 0.5, every: 5, layers });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.removed, before.length);
    const now = await contours();
    assert.equal(now.length, r.data.created);
    assert.ok(!now.some((e) => before.some((b) => b.id === e.id)));
    assert.equal((await t.master.post(`/api/projects/${t.project.id}/undo`, {})).status, 200);
    assert.deepEqual((await contours()).map((e) => e.id).sort(), before.map((e) => e.id).sort());
  });

  it('a scan not classified: nothing drawn, the earlier contours stay, and it says so', async () => {
    const before = (await contours()).length;
    const r = await t.master.post(url(), { scanIds: [bare], interval: 1, every: 5, layers });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.noGround, true);
    assert.equal((await contours()).length, before);
  });

  it('only masters; refuses no scans, a bad interval or spacing, and layers not of this project', async () => {
    assert.equal((await t.jano.post(url(), { scanIds: [ground], interval: 1, every: 5, layers })).status, 403);
    assert.equal((await t.master.post(url(), { scanIds: [], interval: 1, every: 5, layers })).status, 400);
    assert.equal((await t.master.post(url(), { scanIds: [ground], interval: -1, every: 5, layers })).status, 400);
    assert.equal((await t.master.post(url(), { scanIds: [ground], interval: 1, every: 0, layers })).status, 400);
    assert.equal((await t.master.post(url(), { scanIds: [ground], interval: 1, every: 5, layers: { basic: 999999, index: layers.index } })).status, 400);
  });

  it('the scan list says which scans are classified', async () => {
    const s = (await t.master.get(`/api/projects/${t.project.id}/scans`)).data.find((x) => x.id === bare);
    assert.equal(s.classifiedAt, null);
  });
});
