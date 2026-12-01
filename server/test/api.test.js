import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { converterFailure, converterMessage, scanDir } from '../lib/convert.js';
import { client, lasBytes, readLas, setupCode, startInstance, waitFor, writeTinyOctree } from './helpers.js';

async function setupMaster(inst) {
  const m = client(inst.base);
  const r = await m.post('/api/setup', { code: setupCode(inst), username: 'matej', displayName: 'Matej', password: 'secret-pass-1' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return m;
}

describe('setup and sign-in', () => {
  let inst;
  before(async () => { inst = await startInstance(); });
  after(() => inst.close());

  it('reports that setup is needed and refuses a wrong code', async () => {
    const c = client(inst.base);
    assert.deepEqual((await c.get('/api/session')).data, { user: null, setupNeeded: true });
    const r = await c.post('/api/setup', { code: 'WRONG-CODE', username: 'x1', password: 'secret-pass-1' });
    assert.equal(r.status, 403);
  });

  it('creates the master with the setup code, then refuses a second setup', async () => {
    const m = await setupMaster(inst);
    const s = await m.get('/api/session');
    assert.equal(s.data.user.role, 'master');
    assert.equal(s.data.setupNeeded, false);
    const again = await client(inst.base).post('/api/setup', { code: 'ANY', username: 'y1', password: 'secret-pass-1' });
    assert.equal(again.status, 409);
  });

  it('signs in and out', async () => {
    const c = client(inst.base);
    assert.equal((await c.post('/api/login', { username: 'matej', password: 'nope-nope' })).status, 401);
    const ok = await c.post('/api/login', { username: 'MATEJ', password: 'secret-pass-1' });
    assert.equal(ok.status, 200);
    assert.equal((await c.get('/api/session')).data.user.username, 'matej');
    await c.post('/api/logout', {});
    assert.equal((await c.get('/api/session')).data.user, null);
  });

  it('rejects changing requests without the X-TP header', async () => {
    const c = client(inst.base);
    const r = await c.post('/api/login', { username: 'matej', password: 'secret-pass-1' }, { headers: { 'x-tp': '' } });
    assert.equal(r.status, 403);
  });

  it('redirects the app page to the sign-in page when signed out', async () => {
    const r = await client(inst.base).get('/', { raw: true });
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), '/login');
  });

  it('serves the guide to anyone, also signed out: Slovak at /navod, English at /guide', async () => {
    fs.writeFileSync(path.join(inst.cfg.webDir, 'guide-sk.html'), '<!doctype html><title>Návod</title>');
    fs.writeFileSync(path.join(inst.cfg.webDir, 'guide-en.html'), '<!doctype html><title>User guide</title>');
    for (const [url, text] of [['/navod', /Návod/], ['/guide', /User guide/]]) {
      const r = await client(inst.base).get(url, { raw: true });
      assert.equal(r.status, 200);
      assert.match(r.headers.get('content-type'), /text\/html/);
      assert.match(await r.text(), text);
    }
  });
});

describe('settings that follow the user', () => {
  let inst; let master;
  before(async () => { inst = await startInstance(); master = await setupMaster(inst); });
  after(() => inst.close());

  it('stores, returns, replaces and deletes settings per user', async () => {
    assert.deepEqual((await master.get('/api/me/prefs')).data, {});
    const put = (k, v) => fetch(`${inst.base}/api/me/prefs/${k}`, { method: 'PUT', headers: { cookie: master.cookie, 'x-tp': '1', 'content-type': 'application/json' }, body: JSON.stringify(v) });
    assert.equal((await put('display', { value: { shape: 'square', size: 2 } })).status, 200);
    assert.equal((await put('theme', { value: 'light' })).status, 200);
    assert.equal((await put('theme', { value: 'dark' })).status, 200);
    assert.deepEqual((await master.get('/api/me/prefs')).data, { display: { shape: 'square', size: 2 }, theme: 'dark' });
    assert.equal((await put('Bad Key', { value: 1 })).status, 400);
    assert.equal((await put('big', { value: 'x'.repeat(300 * 1024) })).status, 413);
    assert.equal((await master.del('/api/me/prefs/theme')).status, 200);
    assert.deepEqual(Object.keys((await master.get('/api/me/prefs')).data), ['display']);
    // The defaults are a fixed set (the master's settings when they were taken, see db.js migration 6), shown to
    // every account that has not chosen its own; nobody's later change, the master's included, alters them.
    inst.db.prepare(`INSERT INTO pref_defaults (key, value) VALUES ('display', '{"shape":"ball","size":4}'), ('theme', '"dark"')`).run();
    await master.post('/api/users', { username: 'kubo', password: 'worker-pass-1' });
    const w = client(inst.base);
    await w.post('/api/login', { username: 'kubo', password: 'worker-pass-1' });
    assert.deepEqual((await w.get('/api/me/prefs')).data, { display: { shape: 'ball', size: 4 }, theme: 'dark' });
    // The master changing their own settings now changes only theirs.
    assert.equal((await put('display', { value: { shape: 'square', size: 3 } })).status, 200);
    assert.equal((await put('theme', { value: 'light' })).status, 200);
    assert.equal((await put('cad-points', { value: { size: 9 } })).status, 200);
    assert.equal((await master.del('/api/me/prefs/theme')).status, 200);
    assert.deepEqual((await w.get('/api/me/prefs')).data, { display: { shape: 'ball', size: 4 }, theme: 'dark' });
    // A worker's own change is theirs; a new account still starts from the defaults.
    const wput = (k, v) => fetch(`${inst.base}/api/me/prefs/${k}`, { method: 'PUT', headers: { cookie: w.cookie, 'x-tp': '1', 'content-type': 'application/json' }, body: JSON.stringify(v) });
    assert.equal((await wput('display', { value: { shape: 'circle', size: 1 } })).status, 200);
    assert.deepEqual((await w.get('/api/me/prefs')).data, { display: { shape: 'circle', size: 1 }, theme: 'dark' });
    await master.post('/api/users', { username: 'zuza', password: 'worker-pass-1' });
    const z = client(inst.base);
    await z.post('/api/login', { username: 'zuza', password: 'worker-pass-1' });
    assert.deepEqual((await z.get('/api/me/prefs')).data, { display: { shape: 'ball', size: 4 }, theme: 'dark' });
  });
});

describe('users, projects and scans', () => {
  let inst; let master; let worker;
  before(async () => {
    inst = await startInstance();
    master = await setupMaster(inst);
    const w = await master.post('/api/users', { username: 'jano', displayName: 'Jano', password: 'worker-pass-1' });
    assert.equal(w.status, 201);
    assert.equal(w.data.role, 'worker');
    worker = client(inst.base);
    assert.equal((await worker.post('/api/login', { username: 'jano', password: 'worker-pass-1' })).status, 200);
  });
  after(() => inst.close());

  it('lets only the master manage users', async () => {
    assert.equal((await worker.get('/api/users')).status, 403);
    assert.equal((await worker.post('/api/users', { username: 'zz', password: 'worker-pass-1' })).status, 403);
    const list = await master.get('/api/users');
    assert.deepEqual(list.data.map((u) => u.username).sort(), ['jano', 'matej']);
    assert.equal((await master.post('/api/users', { username: 'JANO', password: 'worker-pass-1' })).status, 409);
    assert.equal((await master.post('/api/users', { username: 'a b', password: 'worker-pass-1' })).status, 400);
    assert.equal((await master.post('/api/users', { username: 'kubo', password: 'short' })).status, 400);
  });

  it('signs a deactivated user out', async () => {
    const u = await master.post('/api/users', { username: 'temp', password: 'brief-pass-1' });
    const t = client(inst.base);
    await t.post('/api/login', { username: 'temp', password: 'brief-pass-1' });
    assert.equal((await t.get('/api/session')).data.user.username, 'temp');
    await master.patch(`/api/users/${u.data.id}`, { active: false });
    assert.equal((await t.get('/api/session')).data.user, null);
    assert.equal((await t.post('/api/login', { username: 'temp', password: 'brief-pass-1' })).status, 401);
  });

  it('does not let the master lock himself out', async () => {
    const me = (await master.get('/api/session')).data.user;
    assert.equal((await master.patch(`/api/users/${me.id}`, { role: 'worker' })).status, 400);
    assert.equal((await master.patch(`/api/users/${me.id}`, { active: false })).status, 400);
  });

  it('creates projects (master only) and hides them from workers without an area', async () => {
    assert.equal((await worker.post('/api/projects', { name: 'X' })).status, 403);
    const p = await master.post('/api/projects', { name: 'Most Beckov', description: 'rail bridge' });
    assert.equal(p.status, 201);
    assert.equal(p.data.origin, null);
    assert.equal((await master.get('/api/projects')).data.length, 1);
    assert.deepEqual((await worker.get('/api/projects')).data, []);
    assert.equal((await worker.get(`/api/projects/${p.data.id}`)).status, 404);
  });

  it('shows a project to the workers assigned to it, but not its whole scans', async () => {
    const p = (await master.post('/api/projects', { name: 'Members' })).data;
    const jano = (await master.get('/api/users')).data.find((u) => u.username === 'jano');
    const put = (body, who = master) => fetch(`${inst.base}/api/projects/${p.id}/members`, { method: 'PUT', headers: { cookie: who.cookie, 'x-tp': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await put({ userIds: [jano.id] }, worker)).status, 403);
    assert.equal((await put({ userIds: [99999] })).status, 400);
    assert.equal((await put({ userIds: 'x' })).status, 400);
    const ok = await put({ userIds: [jano.id, jano.id] });
    assert.deepEqual(await ok.json(), [jano.id]);
    assert.deepEqual((await master.get(`/api/projects/${p.id}/members`)).data, [jano.id]);
    assert.deepEqual((await worker.get('/api/projects')).data.map((x) => x.id), [p.id]);
    assert.equal((await worker.get(`/api/projects/${p.id}`)).status, 200);
    assert.deepEqual((await worker.get(`/api/projects/${p.id}/scans`)).data, []);
    assert.equal((await worker.get(`/api/projects/${p.id}/members`)).status, 403);
    await put({ userIds: [] });
    assert.equal((await worker.get(`/api/projects/${p.id}`)).status, 404);
  });

  it('uploads scans, converts them and serves the octree only to allowed users', async () => {
    const p = (await master.post('/api/projects', { name: 'Kanal' })).data;
    const form = new FormData();
    form.append('name', 'SLAM tile 1');
    form.append('kind', 'slam');
    form.append('files', new Blob([lasBytes()]), 'tile1.laz');
    const up = await master.post(`/api/projects/${p.id}/scans`, form);
    assert.equal(up.status, 201, JSON.stringify(up.data));
    assert.equal(up.data.kind, 'slam');
    const scan = await waitFor(async () => {
      const s = (await master.get(`/api/scans/${up.data.id}`)).data;
      return s.status === 'ready' && s;
    });
    assert.equal(scan.pointCount, 1000);
    assert.deepEqual(scan.min, [-487500.25, -1212650.5, 261.7]);
    // The address carries the octree's version, so a browser never mixes a cached old metadata.json with new nodes.
    assert.equal(scan.url, `/data/scans/${scan.id}/v${scan.convertedAt.replace(/\D/g, '')}/metadata.json`);
    // potree-core loads Potree 2 data only from an address that ends in metadata.json (no query string).
    assert.match(scan.url, /\/metadata\.json$/);
    const proj = (await master.get(`/api/projects/${p.id}`)).data;
    assert.deepEqual(proj.origin, [-487501, -1212651, 261]);
    assert.equal(proj.scanCount, 1);

    const meta = await master.get(scan.url);
    assert.equal(meta.status, 200);
    const range = await master.get(`/data/scans/${scan.id}/octree.bin`, { headers: { range: 'bytes=2-5' }, raw: true });
    assert.equal(range.status, 206);
    assert.equal(await range.text(), '2345');
    // potree-core derives the node files by replacing /metadata.json: the version stays on them.
    const versioned = await master.get(scan.url.replace('/metadata.json', '/octree.bin'), { headers: { range: 'bytes=2-5' }, raw: true });
    assert.equal(versioned.status, 206);
    assert.equal(await versioned.text(), '2345');
    assert.equal((await master.get(`/data/scans/${scan.id}/x1/metadata.json`, { raw: true })).status, 404);
    assert.equal((await worker.get(scan.url)).status, 404);
    assert.equal((await client(inst.base).get(scan.url)).status, 401);
    assert.equal((await master.get(`/data/scans/${scan.id}/..%2Ftracepoint.db`)).status, 404);

    // The ground surface for "height above ground" is built in the background (groundgrid.test.js builds real ones);
    // this test converter writes no real points, so the build fails and says why instead of building forever.
    const first = await master.get(`/api/scans/${scan.id}/ground`);
    assert.equal(first.status, 202);
    assert.equal(first.data.status, 'building');
    const failed = await waitFor(async () => {
      const r = await master.get(`/api/scans/${scan.id}/ground`);
      return r.status === 500 && r.data;
    });
    assert.equal(failed.status, 'failed');
    assert.ok(failed.error);
    assert.equal((await worker.get(`/api/scans/${scan.id}/ground`)).status, 404);
  });

  it('refuses files that are not LAS/LAZ', async () => {
    const p = (await master.post('/api/projects', { name: 'Bad' })).data;
    const form = new FormData();
    form.append('files', new Blob([Buffer.from('not a las file at all')]), 'fake.las');
    const r = await master.post(`/api/projects/${p.id}/scans`, form);
    assert.equal(r.status, 400);
    const none = new FormData();
    none.append('files', new Blob([lasBytes()]), 'picture.jpg');
    assert.equal((await master.post(`/api/projects/${p.id}/scans`, none)).status, 400);
  });

  it('soft-deletes a project only with its name typed', async () => {
    const p = (await master.post('/api/projects', { name: 'Throwaway' })).data;
    assert.equal((await master.del(`/api/projects/${p.id}`, { confirmName: 'nope' })).status, 400);
    assert.equal((await master.del(`/api/projects/${p.id}`, { confirmName: 'Throwaway' })).status, 200);
    assert.equal((await master.get(`/api/projects/${p.id}`)).status, 404);
  });
});

describe('conversion failures', () => {
  let inst; let master;
  before(async () => {
    // Like a converter killed half-way: some output written, then failure.
    inst = await startInstance({ run: async ({ out }) => {
      fs.writeFileSync(path.join(out, 'octree.bin'), Buffer.alloc(1024));
      throw new Error('PotreeConverter stopped with exit code 1');
    } });
    master = await setupMaster(inst);
  });
  after(() => inst.close());

  it('marks the scan failed with the reason', async () => {
    const p = (await master.post('/api/projects', { name: 'F' })).data;
    const form = new FormData();
    form.append('files', new Blob([lasBytes()]), 'a.las');
    const up = (await master.post(`/api/projects/${p.id}/scans`, form)).data;
    const s = await waitFor(async () => {
      const r = (await master.get(`/api/scans/${up.id}`)).data;
      return r.status === 'failed' && r;
    });
    assert.match(s.error, /exit code 1/);
    assert.ok(s.log.some((l) => l.includes('ERROR')));
    // The partial octree is removed, the upload is kept for Retry.
    assert.equal(fs.existsSync(scanDir(inst.cfg, p.id, up.id)), false);
    const src = JSON.parse(inst.db.prepare('SELECT source_files FROM scans WHERE id = ?').get(up.id).source_files);
    assert.ok(fs.existsSync(src[0].path));
  });

  it('explains a converter killed by the system as running out of memory', () => {
    assert.match(converterFailure(null, 'SIGKILL'), /ran out of memory/);
    assert.match(converterFailure(null, 'SIGTERM'), /SIGTERM/);
    assert.match(converterFailure(3, null), /exit code 3/);
  });
});

describe('cleaning scans with a box', () => {
  let inst; let master; let project; let scan;
  const runs = [];
  before(async () => {
    // A converter that writes a real (tiny) octree and records what it was given.
    inst = await startInstance({ run: async ({ files, out, onLine }) => {
      runs.push(files.map((f) => ({ name: path.basename(f), points: /cleaned(-\d+)?\.las$/.test(f) ? readLas(f).n : null })));
      onLine('[50%, 1s]');
      writeTinyOctree(out);
    } });
    master = await setupMaster(inst);
    project = (await master.post('/api/projects', { name: 'Clean' })).data;
    const form = new FormData();
    form.append('files', new Blob([lasBytes()]), 'a.las');
    scan = (await master.post(`/api/projects/${project.id}/scans`, form)).data;
    await waitFor(async () => (await master.get(`/api/scans/${scan.id}`)).data.status === 'ready');
  });
  after(() => inst.close());

  const box = { center: [-487500 + 9.5, -1212700 + 10, 255], size: [10, 2, 2], yaw: 0 };

  it('rejects bad requests', async () => {
    assert.equal((await master.post(`/api/projects/${project.id}/clean`, { box, mode: 'crop', scanIds: [scan.id] })).status, 400);
    assert.equal((await master.post(`/api/projects/${project.id}/clean`, { box: { center: [0, 0] }, mode: 'keep', scanIds: [scan.id] })).status, 400);
    assert.equal((await master.post(`/api/projects/${project.id}/clean`, { box, mode: 'keep', scanIds: [9999] })).status, 400);
  });

  it('rebuilds the scan from the points inside the box and keeps the old octree in the trash', async () => {
    // Delete stores a pending deletion (instant); Apply rebuilds the scan with it.
    const r = await master.post(`/api/projects/${project.id}/clean`, { box, mode: 'keep', scanIds: [scan.id] });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(runs.length, 1, 'no rebuild before Apply');
    assert.equal((await master.post(`/api/projects/${project.id}/deletions/apply`, {})).status, 202);
    await waitFor(async () => runs.length === 2 && (await master.get(`/api/scans/${scan.id}`)).data.status === 'ready');
    // The cleaned points, written in parts by several workers (parallel.js), 10 in all.
    assert.ok(runs[1].every((f) => /^cleaned-\d+\.las$/.test(f.name)), JSON.stringify(runs[1]));
    assert.equal(runs[1].reduce((s, f) => s + f.points, 0), 10);
    const trash = fs.readdirSync(inst.cfg.trashDir);
    assert.ok(trash.some((d) => d.startsWith('scan-before-clean-')), trash.join(','));
    assert.ok(inst.db.prepare("SELECT 1 FROM trash_items WHERE kind = 'scan-before-clean' AND scan_id = ?").get(scan.id));
    assert.deepEqual(fs.readdirSync(inst.cfg.uploadsDir), []); // the temporary LAS is gone after conversion
    const log = (await master.get(`/api/scans/${scan.id}`)).data.log;
    assert.ok(log.some((l) => l.includes('10 of 30 points kept')), log.join('\n'));
  });

  it('refuses a cleaning that would remove every point and leaves the scan as it was', async () => {
    const before = runs.length;
    const empty = { center: [0, 0, 0], size: [1, 1, 1], yaw: 0 }; // far from the points
    assert.equal((await master.post(`/api/projects/${project.id}/clean`, { box: empty, mode: 'keep', scanIds: [scan.id] })).status, 201);
    assert.equal((await master.post(`/api/projects/${project.id}/deletions/apply`, {})).status, 202);
    await waitFor(async () => (await master.get(`/api/scans/${scan.id}`)).data.log.some((l) => l.includes('remove every point')));
    const s = (await master.get(`/api/scans/${scan.id}`)).data;
    assert.equal(s.status, 'ready');
    assert.equal(runs.length, before);
  });
});

describe('live messages for converter events', () => {
  it('keeps the message type (the event type must not overwrite it)', () => {
    assert.deepEqual(converterMessage({ scanId: 3, type: 'status', status: 'ready', error: null }, 7),
      { scanId: 3, status: 'ready', error: null, projectId: 7, type: 'scan-status' });
    assert.equal(converterMessage({ scanId: 3, type: 'log', line: 'x' }, 7).type, 'scan-log');
    assert.equal(converterMessage({ scanId: 3, type: 'clean-failed', error: 'e' }, 7).type, 'scan-clean-failed');
  });
});
