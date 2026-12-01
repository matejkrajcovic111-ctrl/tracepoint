// The bin: deleted projects, scans and pre-cleaning octrees can be listed, restored, purged; retention in days.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { client, lasBytes, setupCode, startInstance, waitFor, writeTinyOctree } from './helpers.js';

const DAY = 24 * 3600 * 1000;

async function setupMaster(inst) {
  const m = client(inst.base);
  const r = await m.post('/api/setup', { code: setupCode(inst), username: 'matej', displayName: 'Matej', password: 'secret-pass-1' });
  assert.equal(r.status, 201);
  return m;
}

/** A converter that writes the tiny octree; a cleaned scan reports 10 points so a restore is visible. */
const run = async ({ files, out }) => {
  writeTinyOctree(out);
  if (files.some((f) => /cleaned(-\d+)?\.las$/.test(f))) { // the cleaned LAS parts (parallel.js)
    const p = path.join(out, 'metadata.json');
    fs.writeFileSync(p, JSON.stringify({ ...JSON.parse(fs.readFileSync(p, 'utf8')), points: 10 }));
  }
};

describe('bin', () => {
  let inst; let master; let worker;
  const put = (who, url, body) => fetch(inst.base + url, { method: 'PUT', headers: { cookie: who.cookie, 'x-tp': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) });

  async function projectWithScan(name) {
    const p = (await master.post('/api/projects', { name })).data;
    const form = new FormData();
    form.append('files', new Blob([lasBytes()]), 'a.las');
    const s = (await master.post(`/api/projects/${p.id}/scans`, form)).data;
    await waitFor(async () => (await master.get(`/api/scans/${s.id}`)).data.status === 'ready');
    return { p, s };
  }

  before(async () => {
    inst = await startInstance({ run });
    master = await setupMaster(inst);
    await master.post('/api/users', { username: 'jano', password: 'worker-pass-1' });
    worker = client(inst.base);
    await worker.post('/api/login', { username: 'jano', password: 'worker-pass-1' });
  });
  after(() => inst.close());

  it('lists a deleted project with its size and expiry, for masters only', async () => {
    const { p } = await projectWithScan('Ulica');
    assert.equal((await master.del(`/api/projects/${p.id}`, { confirmName: 'Ulica' })).status, 200);
    const bin = (await master.get('/api/trash')).data;
    const item = bin.items.find((i) => i.kind === 'project' && i.projectId === p.id);
    assert.ok(item, JSON.stringify(bin));
    assert.equal(item.label, 'Ulica');
    assert.equal(item.deletedBy, 'Matej');
    assert.ok(item.bytes > 0);
    assert.equal(Date.parse(item.expiresAt) - Date.parse(item.deletedAt), 7 * DAY);
    assert.equal(bin.days, 7);
    assert.ok(bin.totalBytes >= item.bytes);
    assert.equal((await worker.get('/api/trash')).status, 403);
    assert.equal((await worker.post(`/api/trash/${item.id}/restore`, {})).status, 403);
    assert.equal((await worker.del(`/api/trash/${item.id}`)).status, 403);
    assert.equal((await worker.del('/api/trash')).status, 403);
    assert.equal((await put(worker, '/api/trash/settings', { days: 3 })).status, 403);
  });

  it('restores a project with its scans', async () => {
    const { p, s } = await projectWithScan('Obnova');
    await master.del(`/api/projects/${p.id}`, { confirmName: 'Obnova' });
    const item = (await master.get('/api/trash')).data.items.find((i) => i.kind === 'project' && i.projectId === p.id);
    assert.equal((await master.post(`/api/trash/${item.id}/restore`, {})).status, 200);
    assert.ok((await master.get('/api/projects')).data.some((x) => x.id === p.id));
    assert.equal((await master.get(`/data/scans/${s.id}/metadata.json`, { raw: true })).status, 200);
    assert.ok(!(await master.get('/api/trash')).data.items.some((i) => i.id === item.id));
  });

  it('restores a scan whose project is in the bin only together with the project', async () => {
    const { p, s } = await projectWithScan('Dvojitý');
    await master.del(`/api/scans/${s.id}`);
    await master.del(`/api/projects/${p.id}`, { confirmName: 'Dvojitý' });
    const scanItem = (await master.get('/api/trash')).data.items.find((i) => i.kind === 'scan' && i.scanId === s.id);
    const refused = await master.post(`/api/trash/${scanItem.id}/restore`, {});
    assert.equal(refused.status, 409);
    assert.equal(refused.data.code, 'project-in-bin');
    const ok = await master.post(`/api/trash/${scanItem.id}/restore`, { withProject: true });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.ok((await master.get('/api/projects')).data.some((x) => x.id === p.id));
    assert.equal((await master.get(`/api/scans/${s.id}`)).data.status, 'ready');
    assert.equal((await master.get(`/data/scans/${s.id}/metadata.json`, { raw: true })).status, 200);
  });

  it('keeps the octree from before a cleaning and can put it back', async () => {
    const { p, s } = await projectWithScan('Čistenie');
    const box = { center: [-487500 + 9.5, -1212700 + 10, 255], size: [10, 2, 2], yaw: 0 };
    assert.equal((await master.post(`/api/projects/${p.id}/clean`, { box, mode: 'keep', scanIds: [s.id] })).status, 201);
    assert.equal((await master.post(`/api/projects/${p.id}/deletions/apply`, {})).status, 202);
    await waitFor(async () => (await master.get(`/api/scans/${s.id}`)).data.pointCount === 10);
    const items = (await master.get('/api/trash')).data.items;
    const old = items.find((i) => i.kind === 'scan-before-clean' && i.scanId === s.id);
    assert.ok(old, JSON.stringify(items));
    const r = await master.post(`/api/trash/${old.id}/restore`, {});
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const back = (await master.get(`/api/scans/${s.id}`)).data;
    assert.equal(back.pointCount, 30);
    assert.equal(back.status, 'ready');
    const after = (await master.get('/api/trash')).data.items.filter((i) => i.kind === 'scan-before-clean' && i.scanId === s.id);
    assert.equal(after.length, 1);
    assert.match(after[0].label, /after cleaning/);
  });

  it('refuses to restore a pre-cleaning octree while the scan is being converted', async () => {
    const { p, s } = await projectWithScan('Zaneprázdnený');
    const box = { center: [-487500 + 9.5, -1212700 + 10, 255], size: [10, 2, 2], yaw: 0 };
    await master.post(`/api/projects/${p.id}/clean`, { box, mode: 'keep', scanIds: [s.id] });
    await master.post(`/api/projects/${p.id}/deletions/apply`, {});
    await waitFor(async () => (await master.get(`/api/scans/${s.id}`)).data.pointCount === 10);
    const old = (await master.get('/api/trash')).data.items.find((i) => i.kind === 'scan-before-clean' && i.scanId === s.id);
    inst.db.prepare("UPDATE scans SET status = 'converting' WHERE id = ?").run(s.id);
    assert.equal((await master.post(`/api/trash/${old.id}/restore`, {})).status, 409);
    inst.db.prepare("UPDATE scans SET status = 'ready' WHERE id = ?").run(s.id);
  });

  it('changes the retention and purges items one by one or all at once', async () => {
    assert.equal((await put(master, '/api/trash/settings', { days: 0 })).status, 400);
    assert.equal((await put(master, '/api/trash/settings', { days: 400 })).status, 400);
    assert.equal((await put(master, '/api/trash/settings', { days: 3 })).status, 200);
    let bin = (await master.get('/api/trash')).data;
    assert.equal(bin.days, 3);
    for (const i of bin.items) assert.equal(Date.parse(i.expiresAt) - Date.parse(i.deletedAt), 3 * DAY);
    const one = bin.items[0];
    const folder = path.join(inst.cfg.trashDir, one.folder);
    assert.ok(fs.existsSync(folder));
    assert.equal((await master.del(`/api/trash/${one.id}`)).status, 200);
    assert.ok(!fs.existsSync(folder));
    assert.equal((await master.del('/api/trash')).status, 200);
    bin = (await master.get('/api/trash')).data;
    assert.deepEqual(bin.items, []);
    assert.equal(bin.totalBytes, 0);
    assert.deepEqual(fs.readdirSync(inst.cfg.trashDir), []);
  });
});
