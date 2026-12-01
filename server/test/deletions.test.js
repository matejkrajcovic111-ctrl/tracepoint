// Instant cleaning: Delete stores a pending deletion (no rebuild); Apply (button or the automatic time) rebuilds each
// scan once with all its pending deletions. Every reader of scan points skips pending-deleted points.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { autoApplyDue, deletionsKeep } from '../lib/deletions.js';
import { startInstance, teamProject, waitFor } from './helpers.js';

const O = [-487000, -1212000, 250];
const LOOK = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0];
const SQ = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
const at = (x, y, z) => [O[0] + x, O[1] + y, O[2] + z];

describe('deletionsKeep (the server twin of the viewer rule)', () => {
  const rows = (...ds) => ds.map((d, i) => ({ id: i + 1, mode: d.mode, shape: d.shape }));
  it('remove box, keep polygon, AND of both, behind the camera never deleted', () => {
    const keeps = deletionsKeep(rows(
      { mode: 'keep', shape: { polygons: [{ m: LOOK, poly: SQ }] } },
      { mode: 'remove', shape: { box: { center: at(0, 0, -5), size: [1, 1, 1], yaw: 0 } } },
    ), O);
    assert.equal(keeps(...at(0.1, 0.1, -1)), true);
    assert.equal(keeps(...at(0.1, 0.1, -5)), false);
    assert.equal(keeps(...at(5, 0, -1)), false);
    assert.equal(deletionsKeep(rows({ mode: 'remove', shape: { polygons: [{ m: LOOK, poly: SQ }] } }), O)(...at(0.1, 0.1, 3)), true);
  });
  it('no rows: keeps everything', () => assert.equal(deletionsKeep([], O)(1, 2, 3), true));
});

describe('autoApplyDue (the automatic Apply, caught up after the server was off or asleep)', () => {
  const day = (h, m = 0) => new Date(2026, 10, 30, h, m);
  it('off, or before the chosen time today: not due', () => {
    assert.equal(autoApplyDue({ on: false, time: '02:00', last: null }, day(3)), false);
    assert.equal(autoApplyDue({ on: true, time: '22:30', last: null }, day(22, 29)), false);
  });
  it('after the chosen time and not run since: due (also hours later, when the computer wakes)', () => {
    assert.equal(autoApplyDue({ on: true, time: '02:00', last: null }, day(2, 1)), true);
    assert.equal(autoApplyDue({ on: true, time: '02:00', last: day(1, 59, 0).toISOString() }, day(9)), true);
  });
  it('already run after today\'s time: not due again', () => {
    assert.equal(autoApplyDue({ on: true, time: '02:00', last: day(2, 5).toISOString() }, day(9)), false);
  });
});

describe('pending deletions over HTTP', () => {
  let inst; let t; let scanId; let pid;
  const polygons = [{ m: LOOK, poly: SQ }];
  before(async () => {
    inst = await startInstance();
    t = await teamProject(inst, 'Ulica');
    pid = t.project.id;
    const form = new FormData();
    form.append('files', new Blob([Buffer.concat([Buffer.from('LASF'), Buffer.alloc(400)])]), 'a.las');
    scanId = (await t.master.post(`/api/projects/${pid}/scans`, form)).data.id;
    await waitFor(async () => (await t.master.get(`/api/scans/${scanId}`)).data.status === 'ready');
  });
  after(() => inst.close());
  const clean = (who, body) => who.post(`/api/projects/${pid}/clean`, { mode: 'remove', scanIds: [scanId], polygons, ...body });

  it('Delete stores a pending deletion and starts no rebuild; members see it', async () => {
    const r = await clean(t.master);
    assert.equal(r.status, 201);
    assert.equal(r.data.deletion.mode, 'remove');
    assert.deepEqual(r.data.deletion.scanIds, [scanId]);
    assert.equal(inst.converter.isQueued(scanId), false);
    const list = await t.jano.get(`/api/projects/${pid}/deletions`);
    assert.equal(list.status, 200);
    assert.equal(list.data.deletions.length, 1);
  });
  it('masters only: workers cannot delete, undo or apply', async () => {
    assert.equal((await clean(t.jano)).status, 403);
    const id = (await t.master.get(`/api/projects/${pid}/deletions`)).data.deletions[0].id;
    assert.equal((await t.jano.del(`/api/projects/${pid}/deletions/${id}`)).status, 403);
    assert.equal((await t.jano.post(`/api/projects/${pid}/deletions/apply`, {})).status, 403);
  });
  it('undo drops one pending deletion', async () => {
    const id = (await clean(t.master)).data.deletion.id;
    assert.equal((await t.master.del(`/api/projects/${pid}/deletions/${id}`)).status, 204);
    assert.ok(!(await t.master.get(`/api/projects/${pid}/deletions`)).data.deletions.some((d) => d.id === id));
  });
  it('at most 32 pending deletions per project', async () => {
    const have = (await t.master.get(`/api/projects/${pid}/deletions`)).data.deletions.length;
    for (let i = have; i < 32; i++) assert.equal((await clean(t.master)).status, 201);
    const r = await clean(t.master);
    assert.equal(r.status, 409);
    assert.match(r.data.error, /Apply the pending cleaning first/);
  });
  it('Apply queues one rebuild per scan with the ids it read; deletions added meanwhile stay', async () => {
    const calls = [];
    inst.converter.enqueueApply = (...a) => calls.push(a); // the rebuild itself is tested in clean.test.js
    const r = await t.master.post(`/api/projects/${pid}/deletions/apply`, {});
    assert.equal(r.status, 202);
    assert.deepEqual(r.data.scanIds, [scanId]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], scanId);
    assert.equal(calls[0][1].length, 32, 'the ids it read');
  });
  it('the automatic Apply setting: masters set it, everyone reads it', async () => {
    assert.equal((await t.jano.put('/api/cleaning/auto', { on: true, time: '03:15' })).status, 403);
    assert.equal((await t.master.put('/api/cleaning/auto', { on: true, time: '25:00' })).status, 400);
    assert.equal((await t.master.put('/api/cleaning/auto', { on: true, time: '03:15' })).status, 200);
    assert.deepEqual((await t.jano.get('/api/cleaning/auto')).data, { on: true, time: '03:15' });
  });
});

describe('Apply rebuilds with exactly the deletions it read', () => {
  it('removes their links, keeps a deletion added meanwhile, and drops deletions with no scans left', async () => {
    const { applyDone, pendingFor } = await import('../lib/deletions.js');
    const { openDb } = await import('../lib/db.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-del-'));
    const db = openDb(path.join(dir, 'x.db'));
    try {
      db.prepare("INSERT INTO projects (id, name, created_at) VALUES (1, 'P', 'now')").run();
      for (const id of [1, 2]) db.prepare("INSERT INTO scans (id, project_id, name, kind, status, source_files) VALUES (?, 1, 's', 'other', 'ready', '[]')").run(id);
      const add = (scans) => {
        const id = Number(db.prepare("INSERT INTO deletions (project_id, mode, shape, user_id, created_at) VALUES (1, 'remove', '{}', NULL, 'now')").run().lastInsertRowid);
        for (const s of scans) db.prepare('INSERT INTO deletion_scans (deletion_id, scan_id) VALUES (?, ?)').run(id, s);
        return id;
      };
      const a = add([1, 2]), b = add([1]);
      const read = pendingFor(db, 1).map((d) => d.id);
      assert.deepEqual(read, [a, b]);
      const c = add([1]); // added while the rebuild runs
      applyDone(db, 1, read);
      assert.deepEqual(pendingFor(db, 1).map((d) => d.id), [c]);
      assert.deepEqual(pendingFor(db, 2).map((d) => d.id), [a], 'a still names scan 2');
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM deletions WHERE id = ?').get(b).n, 0, 'b had no scans left');
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('point export skips pending-deleted points', () => {
  it('per scan: the scan\'s own deletions on top of the shared inside test', async () => {
    const { exportPointsToLas } = await import('../lib/pointexport.js');
    const { readLas, writeTinyOctree } = await import('./helpers.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-delx-'));
    try {
      writeTinyOctree(dir); // 30 points, x = offset + 0..29
      const origin = [-487500, -1212700, 250];
      const keeps = deletionsKeep([{ id: 1, mode: 'remove', shape: { box: { center: [-487500 + 9.5, -1212690, 255], size: [10, 2, 2], yaw: 0 } } }], origin);
      const out = path.join(dir, 'x.las');
      assert.equal((await exportPointsToLas({ dirs: [dir], out, keeps: [keeps] })).points, 20);
      assert.equal((await exportPointsToLas({ dirs: [dir], out, keeps: [keeps], inside: (x) => x < -487500 + 20 })).points, 10);
      assert.equal((await exportPointsToLas({ dirs: [dir], out, keeps: [null] })).points, 30);
      assert.equal(readLas(out).n, 30);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
