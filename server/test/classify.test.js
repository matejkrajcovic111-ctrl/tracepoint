// Classifying the scans of a project (masters, start page → right-click a project → Classify…).
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { lasBytes, startInstance, teamProject, waitFor, writeTinyOctree } from './helpers.js';

describe('classifying a project', () => {
  let inst; let t; const scans = []; let delay = 0;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const state = async () => (await t.master.get(`/api/projects/${t.project.id}/classify`)).data;
  before(async () => {
    // A real (tiny) octree, so the ground classification has points to read.
    inst = await startInstance({ run: async ({ out, onLine }) => { onLine('converting…'); if (delay) await wait(delay); writeTinyOctree(out); } });
    t = await teamProject(inst, 'Triedy');
    for (let i = 0; i < 2; i++) {
      const form = new FormData();
      form.append('files', new Blob([lasBytes()]), `s${i}.las`);
      const s = (await t.master.post(`/api/projects/${t.project.id}/scans`, form)).data;
      await waitFor(async () => (await t.master.get(`/api/scans/${s.id}`)).data.status === 'ready', 5000);
      scans.push(s.id);
    }
  });
  after(() => inst.close());

  it('says which scans are classified (masters only)', async () => {
    const s = await state();
    assert.deepEqual(s.scans.map((x) => x.classifiedAt), [null, null]);
    assert.deepEqual(s.methods, ['ground', 'ai']);
    // No service in the tests: the AI method says why it is off.
    assert.equal(s.service.ok, false);
    assert.match(s.service.error, /not running/);
    assert.equal((await t.jano.get(`/api/projects/${t.project.id}/classify`)).status, 403);
    assert.equal((await t.jano.post(`/api/projects/${t.project.id}/classify`, { method: 'ground', scope: 'all' })).status, 403);
  });

  it('finds the ground in the chosen scans, rebuilds them and remembers it', async () => {
    const bad = (b) => t.master.post(`/api/projects/${t.project.id}/classify`, b);
    assert.equal((await bad({ method: 'magic', scope: 'all' })).status, 400);
    assert.equal((await bad({ method: 'ground', scope: 'some' })).status, 400);
    assert.equal((await bad({ method: 'ground', scope: 'chosen', scanIds: [99999] })).status, 400);
    const r = await bad({ method: 'ground', scope: 'chosen', scanIds: [scans[1]] });
    assert.equal(r.status, 202, JSON.stringify(r.data));
    assert.deepEqual(r.data.scanIds, [scans[1]]);
    const seen = [];
    await waitFor(async () => {
      const s = await state();
      const x = s.scans.find((y) => y.id === scans[1]);
      if (x.state) seen.push(x.state.phase);
      return x.classifiedAt && !x.state;
    }, 10000);
    const s = await state();
    assert.equal(s.scans.find((x) => x.id === scans[1]).classifyMethod, 'ground');
    assert.equal(s.scans.find((x) => x.id === scans[0]).classifiedAt, null);
    const log = (await t.master.get(`/api/scans/${scans[1]}`)).data.log.join('\n');
    assert.match(log, /Classifying: finding the ground/);
    assert.match(log, /points are ground/);
    // The version before is in the bin, so it can be undone.
    const bin = (await t.master.get('/api/trash')).data.items;
    assert.ok(bin.some((b) => b.scanId === scans[1] && /before classification/.test(b.label)), JSON.stringify(bin));
  });

  it('AI is refused with the reason while the service is not running', async () => {
    const r = await t.master.post(`/api/projects/${t.project.id}/classify`, { method: 'ai', scope: 'all' });
    assert.equal(r.status, 409);
    assert.match(r.data.error, /not running/);
  });

  it('stop: the waiting scans are dropped, the one in progress finishes', async () => {
    assert.equal((await t.master.post(`/api/projects/${t.project.id}/classify/stop`)).status, 409);
    // How many times each scan was classified, from its log (classified_at has whole seconds only).
    const runs = async () => Promise.all(scans.map(async (id) => (await t.master.get(`/api/scans/${id}`)).data.log.filter((l) => /finding the ground/.test(l)).length));
    const before = await runs();
    delay = 600;
    const r = await t.master.post(`/api/projects/${t.project.id}/classify`, { method: 'ground', scope: 'all' });
    assert.equal(r.data.scanIds.length, 2);
    await waitFor(async () => (await state()).scans.some((x) => x.state?.phase === 'converting'), 5000);
    assert.equal((await t.jano.post(`/api/projects/${t.project.id}/classify/stop`)).status, 403);
    const stop = await t.master.post(`/api/projects/${t.project.id}/classify/stop`);
    assert.equal(stop.status, 200, JSON.stringify(stop.data));
    assert.deepEqual(stop.data, { dropped: 1, finishing: 1 });
    await waitFor(async () => (await state()).scans.every((x) => !x.state), 10000);
    delay = 0;
    const after = await runs();
    // Exactly one scan was classified again.
    assert.equal(after.reduce((a, v, i) => a + v - before[i], 0), 1, `${before} → ${after}`);
  });

  it('"all" takes every ready scan', async () => {
    const r = await t.master.post(`/api/projects/${t.project.id}/classify`, { method: 'ground', scope: 'all' });
    assert.equal(r.data.scanIds.length, 2);
    await waitFor(async () => (await state()).scans.every((x) => !x.state), 10000);
  });
});
