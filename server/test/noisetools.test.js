// Noise cleaning around a project: a preview sweep (how many points each strength would remove, and where), stopping
// a running cleaning, undoing it, and cleaning new uploads automatically.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { denoiseOctreeToLas } from '../lib/denoise.js';
import { noiseSweep } from '../lib/noisepreview.js';
import { migrate, openDb } from '../lib/db.js';
import { noisyPoints, writePointsOctree } from './denoise.test.js';
import { client, setupCode, startInstance, waitFor } from './helpers.js';

describe('noise sweep (preview)', () => {
  let dir;
  before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-sweep-')); writePointsOctree(dir, noisyPoints().pts); });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('counts what each strength would remove, the same as the cleaning itself, and where those points are', async () => {
    const seen = [];
    const r = await noiseSweep({ dir, onProgress: (f) => seen.push(f) });
    assert.equal(r.total, 403);
    for (const level of ['mild', 'medium', 'strong']) {
      const out = path.join(dir, `${level}.las`);
      const c = await denoiseOctreeToLas({ dir, out, level });
      assert.equal(r.removed[level], c.total - c.kept, level);
    }
    assert.equal(r.removed.mild, 3);
    // x, y of every removed point (the three lonely ones), real coordinates.
    const xy = [...r.marks.mild];
    assert.equal(xy.length, 6);
    for (const [x, y] of noisyPoints().lonely) assert.ok(xy.some((v, i) => i % 2 === 0 && Math.abs(v - x) < 0.01 && Math.abs(xy[i + 1] - y) < 0.01));
    assert.ok(seen.length && seen.every((f) => f >= 0 && f <= 1));
  });

  it('splits the work over several CPU cores with exactly the same counts and positions as one', async () => {
    const one = await noiseSweep({ dir, workers: 1 });
    const three = await noiseSweep({ dir, workers: 3 });
    assert.equal(one.workers, 1);
    assert.equal(three.workers, 3);
    assert.equal(three.total, one.total);
    assert.deepEqual(three.removed, one.removed);
    const pairs = (a) => [...a].reduce((o, v, i) => (i % 2 ? o : [...o, `${v.toFixed(3)},${a[i + 1].toFixed(3)}`]), []).sort();
    for (const l of ['mild', 'medium', 'strong']) assert.deepEqual(pairs(three.marks[l]), pairs(one.marks[l]), l);
  });

  it('stops all its workers when told to stop', async () => {
    let calls = 0;
    await assert.rejects(noiseSweep({ dir, workers: 3, onProgress: () => { if (++calls > 1) throw new Error('stop'); } }), /stop/);
  });

  it('keeps at most maxMarks positions per strength, but counts them all', async () => {
    const r = await noiseSweep({ dir, maxMarks: 1, workers: 2 });
    assert.equal(r.removed.mild, 3);
    assert.equal(r.marks.mild.length, 2);
  });
});

describe('database update 10', () => {
  it('links scans cleaned before it to their latest earlier octree in the bin, so they can be undone', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-mig-'));
    const db = openDb(path.join(dir, 'x.db'));
    try {
      // Back to the state before update 10.
      db.exec('DROP TABLE comments; ALTER TABLE sessions DROP COLUMN last_used_at; DROP INDEX operations_redo; DROP TABLE parcel_tiles; DROP TABLE deletion_scans; DROP TABLE deletions; ALTER TABLE scans DROP COLUMN classify_method; ALTER TABLE scans DROP COLUMN classified_at; ALTER TABLE scans DROP COLUMN densify; ALTER TABLE scans DROP COLUMN denoise_trash_id; ALTER TABLE projects DROP COLUMN auto_denoise; PRAGMA user_version = 9');
      db.exec("INSERT INTO projects (id, name) VALUES (1, 'P')");
      const scan = (id, cleaned) => db.prepare(`INSERT INTO scans (id, project_id, name, kind, status, source_files, denoise_level, denoised_at)
        VALUES (?, 1, 's', 'slam', 'ready', '[]', ?, ?)`).run(id, cleaned ? 'strong' : null, cleaned ? '2026-11-28T11:00:00Z' : null);
      scan(1, true); scan(2, false);
      const bin = (id, scanId) => db.prepare(`INSERT INTO trash_items (id, kind, project_id, scan_id, folder, label, deleted_at)
        VALUES (?, 'scan-before-clean', 1, ?, 'f', 'l', '2026-11-28T10:00:00Z')`).run(id, scanId);
      bin(5, 1); bin(7, 1); bin(8, 2);
      migrate(db);
      const rows = db.prepare('SELECT id, denoise_trash_id FROM scans ORDER BY id').all().map((r) => ({ ...r }));
      assert.deepEqual(rows, [{ id: 1, denoise_trash_id: 7 }, { id: 2, denoise_trash_id: null }]);
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('project noise tools: preview, stop, undo, automatic', () => {
  let inst; let master; let jano; let project; let delay = 0;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let uploads = 0;
  const upload = async () => {
    const form = new FormData();
    // Each its own file: the same scan twice in a project is refused.
    form.append('files', new Blob([Buffer.concat([Buffer.from('LASF'), Buffer.alloc(400)])]), `a${++uploads}.las`);
    const s = (await master.post(`/api/projects/${project.id}/scans`, form)).data;
    await waitFor(async () => (await master.get(`/api/scans/${s.id}`)).data.status === 'ready', 10000);
    return s;
  };
  const state = async () => (await master.get(`/api/projects/${project.id}/denoise`)).data;
  const idle = () => waitFor(async () => { const s = await state(); return !s.running && !s.preview.running; }, 15000);
  before(async () => {
    inst = await startInstance({ run: async ({ files, out }) => {
      if (delay) await wait(delay);
      const cleaned = files.some((f) => /cleaned(-\d+)?\.las$/.test(f));
      writePointsOctree(out, cleaned ? noisyPoints().pts.slice(0, 400) : noisyPoints().pts);
    } });
    master = client(inst.base);
    await master.post('/api/setup', { code: setupCode(inst), username: 'matej', displayName: 'Matej', password: 'secret-pass-1' });
    project = (await master.post('/api/projects', { name: 'Nástroje' })).data;
    await master.post('/api/users', { username: 'jano', displayName: 'Jano', password: 'worker-pass-1' });
    jano = client(inst.base);
    await jano.post('/api/login', { username: 'jano', password: 'worker-pass-1' });
    await upload(); await upload();
  });
  after(() => inst.close());

  it('a preview sweeps every scan, then tells how many points each strength removes and shows where', async () => {
    assert.equal((await jano.post(`/api/projects/${project.id}/denoise/preview`)).status, 403);
    assert.equal((await state()).preview.running, null);
    const r = await master.post(`/api/projects/${project.id}/denoise/preview`);
    assert.equal(r.status, 202, JSON.stringify(r.data));
    await idle();
    const s = await state();
    assert.equal(s.preview.done, true);
    for (const x of s.scans) assert.deepEqual(x.preview, { total: 403, removed: { mild: 3, medium: 3, strong: 3 } });
    assert.deepEqual(s.preview.removed, { mild: 6, medium: 6, strong: 6 });
    assert.equal(s.preview.total, 806);
    const png = await fetch(`${inst.base}/api/projects/${project.id}/denoise/preview.png?level=mild`, { headers: { cookie: master.cookie } });
    assert.equal(png.status, 200);
    assert.equal(png.headers.get('content-type'), 'image/png');
    assert.equal((await master.get(`/api/projects/${project.id}/denoise/preview.png?level=x`)).status, 400);
    assert.equal((await jano.get(`/api/projects/${project.id}/denoise/preview.png?level=mild`)).status, 403);
  });

  it('stop: the waiting scans are dropped, the one being rebuilt finishes', async () => {
    delay = 400;
    const r = await master.post(`/api/projects/${project.id}/denoise`, { level: 'mild', scope: 'all' });
    assert.equal(r.data.scanIds.length, 2);
    await waitFor(async () => (await state()).running?.done === 0 && (await state()).scans.some((x) => x.state?.phase === 'converting'), 5000);
    const stop = await master.post(`/api/projects/${project.id}/denoise/stop`);
    assert.equal(stop.status, 200, JSON.stringify(stop.data));
    assert.equal(stop.data.dropped, 1);
    assert.equal(stop.data.finishing, 1);
    assert.equal((await jano.post(`/api/projects/${project.id}/denoise/stop`)).status, 403);
    await idle();
    delay = 0;
    const s = await state();
    assert.equal(s.notCleaned, 1);
    assert.equal(s.scans.filter((x) => x.denoisedAt).length, 1);
    // A cleaned scan's preview no longer matches it.
    assert.equal(s.scans.find((x) => x.denoisedAt).preview, null);
    assert.equal((await master.post(`/api/projects/${project.id}/denoise/stop`)).status, 409);
  });

  it('undo puts the scans back as they were before the cleaning (and the browser loads them anew)', async () => {
    const before = await state();
    const cleaned = before.scans.find((x) => x.denoisedAt);
    const scanBefore = (await master.get(`/api/scans/${cleaned.id}`)).data;
    assert.equal(scanBefore.pointCount, 400);
    assert.equal(cleaned.canUndo, true);
    assert.equal((await jano.post(`/api/projects/${project.id}/denoise/undo`)).status, 403);
    const r = await master.post(`/api/projects/${project.id}/denoise/undo`);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.undone, [cleaned.id]);
    const scanAfter = (await master.get(`/api/scans/${cleaned.id}`)).data;
    assert.equal(scanAfter.pointCount, 403);
    assert.notEqual(scanAfter.url, scanBefore.url);
    const s = await state();
    assert.equal(s.notCleaned, 2);
    assert.ok(s.scans.every((x) => !x.denoisedAt && !x.canUndo));
    assert.equal((await master.post(`/api/projects/${project.id}/denoise/undo`)).status, 409);
  });

  it('automatic: new uploads are cleaned with the chosen strength; off again, they are not', async () => {
    assert.equal((await jano.put(`/api/projects/${project.id}/denoise/auto`, { level: 'mild' })).status, 403);
    assert.equal((await master.put(`/api/projects/${project.id}/denoise/auto`, { level: 'x' })).status, 400);
    assert.equal((await master.put(`/api/projects/${project.id}/denoise/auto`, { level: 'medium' })).status, 200);
    assert.equal((await state()).auto, 'medium');
    const s1 = await upload();
    await waitFor(async () => (await state()).scans.find((x) => x.id === s1.id).denoiseLevel === 'medium', 10000);
    await idle();
    assert.equal((await master.put(`/api/projects/${project.id}/denoise/auto`, { level: null })).status, 200);
    const s2 = await upload();
    await wait(300);
    await idle();
    assert.equal((await state()).auto, null);
    assert.equal((await state()).scans.find((x) => x.id === s2.id).denoisedAt, null);
  });
});
