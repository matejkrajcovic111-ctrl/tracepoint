// Noise cleaning: points with too few neighbours (floating dust, passers-by, reflections) are dropped.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { denoiseOctreeToLas, NOISE_LEVELS, VoxelCounts } from '../lib/denoise.js';
import { client, readLas, setupCode, startInstance, TINY_META, waitFor } from './helpers.js';

const BPP = 31;
// Real coordinates near the tiny octree's offset (-487500, -1212700, 250).
export const O = [-487500, -1212700, 250];
/** A 0.4 m x 0.4 m x 0.15 m patch of 400 points (2 cm apart, like a SLAM surface) and three single points metres away from it and each other. */
export function noisyPoints() {
  const pts = [];
  for (let i = 0; i < 400; i++) pts.push([O[0] + 2 + (i % 20) * 0.02, O[1] + 2 + Math.floor(i / 20) * 0.02, O[2] + 5 + (i % 3) * 0.07]);
  const lonely = [[O[0] + 8, O[1] + 2, O[2] + 9], [O[0] + 2, O[1] + 9, O[2] + 5], [O[0] + 6, O[1] + 6, O[2] + 1]];
  return { pts: [...pts, ...lonely], lonely };
}

/** One-node octree (DEFAULT encoding, the tiny octree's attributes) holding the given real points. */
/** parts > 1: a root and parts - 1 children, the points dealt out in turn (every node holds part of the patch). */
export function writePointsOctree(dir, pts, parts = 1) {
  const bufs = Array.from({ length: parts }, (_, j) => {
    const mine = pts.filter((_, i) => i % parts === j);
    const b = Buffer.alloc(mine.length * BPP);
    mine.forEach(([x, y, z, cls = 0], i) => {
      const o = i * BPP;
      b.writeInt32LE(Math.round((x - O[0]) * 1000), o); b.writeInt32LE(Math.round((y - O[1]) * 1000), o + 4); b.writeInt32LE(Math.round((z - O[2]) * 1000), o + 8);
      b[o + 16] = cls; // classification (TINY_META: after position, intensity and the two return counts)
      b.writeUInt16LE(i * parts + j, o + 25);
    });
    return b;
  });
  fs.writeFileSync(path.join(dir, 'octree.bin'), Buffer.concat(bufs));
  let at = 0;
  const recs = bufs.map((b, j) => {
    const rec = Buffer.alloc(22);
    rec[0] = j === 0 && parts > 1 ? 0 : 1;
    rec[1] = j === 0 ? (1 << (parts - 1)) - 1 : 0;
    rec.writeUInt32LE(b.length / BPP, 2); rec.writeBigInt64LE(BigInt(at), 6); rec.writeBigInt64LE(BigInt(b.length), 14);
    at += b.length;
    return rec;
  });
  fs.writeFileSync(path.join(dir, 'hierarchy.bin'), Buffer.concat(recs));
  const lo = [0, 1, 2].map((k) => Math.min(...pts.map((p) => p[k]))), hi = [0, 1, 2].map((k) => Math.max(...pts.map((p) => p[k])));
  const attributes = TINY_META.attributes.map((a) => (a.name === 'position' ? { ...a, min: lo, max: hi } : a));
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({
    ...TINY_META, attributes, points: pts.length, hierarchy: { firstChunkSize: 22 * parts, stepSize: 4, depth: parts > 1 ? 1 : 0 },
  }));
}

describe('voxel neighbour counts', () => {
  it('counts points in a cell and its 26 neighbours, never fewer than there are', () => {
    const v = new VoxelCounts(1, [0, 0, 0]);
    v.add(0.5, 0.5, 0.5); v.add(1.5, 0.5, 0.5); v.add(0.2, 0.3, 0.4);
    v.add(5.5, 5.5, 5.5);
    assert.ok(v.around(0.5, 0.5, 0.5, 99) >= 3);
    assert.ok(v.around(5.5, 5.5, 5.5, 99) >= 1);
    assert.equal(v.around(5.5, 5.5, 5.5, 99), 1);
    // Stops counting once it has enough.
    assert.ok(v.around(0.5, 0.5, 0.5, 2) >= 2);
  });

  it('offers three strengths, stronger looking closer and wanting more neighbours', () => {
    assert.deepEqual(Object.keys(NOISE_LEVELS), ['mild', 'medium', 'strong']);
    assert.ok(NOISE_LEVELS.mild.cell > NOISE_LEVELS.strong.cell);
    assert.ok(NOISE_LEVELS.mild.min < NOISE_LEVELS.strong.min);
  });
});

describe('octree → LAS without noise', () => {
  let dir;
  before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-noise-')); writePointsOctree(dir, noisyPoints().pts); });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  for (const level of Object.keys(NOISE_LEVELS)) {
    it(`${level}: keeps the surface, drops the lonely points`, async () => {
      const out = path.join(dir, `${level}.las`);
      const steps = [];
      const r = await denoiseOctreeToLas({ dir, out, level, onProgress: (f) => steps.push(f) });
      assert.equal(r.total, 403);
      assert.equal(r.kept, 400);
      const las = readLas(out);
      assert.equal(las.n, 400);
      assert.ok(las.pts.every((p) => p.xyz[2] < O[2] + 5.2), 'only the patch is left');
      assert.ok(steps.at(-1) === 1 && steps.some((f) => f <= 0.5), 'progress covers both passes');
    });
  }

  it('refuses an unknown strength', async () => {
    await assert.rejects(denoiseOctreeToLas({ dir, out: path.join(dir, 'x.las'), level: 'nuclear' }), /strength/);
  });
});

describe('cleaning noise from a scan', () => {
  let inst; let master; let project; let scan;
  const runs = [];
  before(async () => {
    inst = await startInstance({ run: async ({ files, out }) => {
      runs.push(files.map((f) => ({ name: path.basename(f), points: /cleaned(-\d+)?\.las$/.test(f) ? readLas(f).n : null })));
      writePointsOctree(out, runs.length === 1 ? noisyPoints().pts : noisyPoints().pts.slice(0, 400));
    } });
    master = client(inst.base);
    await master.post('/api/setup', { code: setupCode(inst), username: 'matej', displayName: 'Matej', password: 'secret-pass-1' });
    project = (await master.post('/api/projects', { name: 'Šum' })).data;
    const form = new FormData();
    form.append('files', new Blob([Buffer.concat([Buffer.from('LASF'), Buffer.alloc(400)])]), 'a.las');
    scan = (await master.post(`/api/projects/${project.id}/scans`, form)).data;
    await waitFor(async () => (await master.get(`/api/scans/${scan.id}`)).data.status === 'ready');
  });
  after(() => inst.close());

  it('rejects a bad strength and non-masters', async () => {
    assert.equal((await master.post(`/api/scans/${scan.id}/denoise`, { level: 'x' })).status, 400);
    await master.post('/api/users', { username: 'jano', displayName: 'Jano', password: 'worker-pass-1' });
    const jano = client(inst.base);
    await jano.post('/api/login', { username: 'jano', password: 'worker-pass-1' });
    assert.equal((await jano.post(`/api/scans/${scan.id}/denoise`, { level: 'mild' })).status, 403);
  });

  it('rebuilds the scan without the noise and keeps the old octree in the bin', async () => {
    const r = await master.post(`/api/scans/${scan.id}/denoise`, { level: 'medium' });
    assert.equal(r.status, 202, JSON.stringify(r.data));
    await waitFor(async () => runs.length === 2 && (await master.get(`/api/scans/${scan.id}`)).data.status === 'ready');
    // The cleaned points, in parts written by several workers (parallel.js), 400 in all.
    assert.ok(runs[1].every((f) => /^cleaned-\d+\.las$/.test(f.name)), JSON.stringify(runs[1]));
    assert.equal(runs[1].reduce((s, f) => s + f.points, 0), 400);
    assert.ok(inst.db.prepare("SELECT 1 FROM trash_items WHERE kind = 'scan-before-clean' AND scan_id = ?").get(scan.id));
    const log = (await master.get(`/api/scans/${scan.id}`)).data.log;
    assert.ok(log.some((l) => l.includes('400 of 403 points kept')), log.join('\n'));
    assert.ok(log.some((l) => l.includes('[CLEANING')), 'progress lines for the scan list');
  });

  it('leaves a scan without noise unchanged', async () => {
    const before = runs.length;
    assert.equal((await master.post(`/api/scans/${scan.id}/denoise`, { level: 'mild' })).status, 202);
    await waitFor(async () => (await master.get(`/api/scans/${scan.id}`)).data.log.some((l) => l.includes('unchanged')));
    assert.equal(runs.length, before);
    assert.equal((await master.get(`/api/scans/${scan.id}`)).data.status, 'ready');
  });
});


describe('cleaning noise from a whole project (start page)', () => {
  let inst; let master; let project; let jano;
  let uploads = 0;
  const upload = async () => {
    const form = new FormData();
    // Each its own file: the same scan twice in a project is refused.
    form.append('files', new Blob([Buffer.concat([Buffer.from('LASF'), Buffer.alloc(400)])]), `a${++uploads}.las`);
    const s = (await master.post(`/api/projects/${project.id}/scans`, form)).data;
    await waitFor(async () => (await master.get(`/api/scans/${s.id}`)).data.status === 'ready');
    return s;
  };
  const state = async () => (await master.get(`/api/projects/${project.id}/denoise`)).data;
  before(async () => {
    inst = await startInstance({ run: async ({ files, out }) => {
      const cleaned = files.some((f) => /cleaned(-\d+)?\.las$/.test(f));
      writePointsOctree(out, cleaned ? noisyPoints().pts.slice(0, 400) : noisyPoints().pts);
    } });
    master = client(inst.base);
    await master.post('/api/setup', { code: setupCode(inst), username: 'matej', displayName: 'Matej', password: 'secret-pass-1' });
    project = (await master.post('/api/projects', { name: 'Šum projekt' })).data;
    await master.post('/api/users', { username: 'jano', displayName: 'Jano', password: 'worker-pass-1' });
    jano = client(inst.base);
    await jano.post('/api/login', { username: 'jano', password: 'worker-pass-1' });
    await upload(); await upload();
  });
  after(() => inst.close());

  it('says how many scans are not cleaned, on the project list too (masters only)', async () => {
    const s = await state();
    assert.equal(s.notCleaned, 2);
    assert.equal(s.running, null);
    assert.deepEqual(s.scans.map((x) => x.denoisedAt), [null, null]);
    const p = (await master.get('/api/projects')).data.find((x) => x.id === project.id);
    assert.deepEqual(p.noise, { notCleaned: 2, running: null, preview: null, auto: null });
    assert.equal((await jano.get(`/api/projects/${project.id}/denoise`)).status, 403);
    assert.equal((await jano.post(`/api/projects/${project.id}/denoise`, { level: 'mild', scope: 'new' })).status, 403);
  });

  it('cleans every scan, remembers it, and shows progress meanwhile', async () => {
    assert.equal((await master.post(`/api/projects/${project.id}/denoise`, { level: 'x', scope: 'new' })).status, 400);
    const r = await master.post(`/api/projects/${project.id}/denoise`, { level: 'mild', scope: 'new' });
    assert.equal(r.status, 202, JSON.stringify(r.data));
    assert.equal(r.data.scanIds.length, 2);
    const seen = [];
    await waitFor(async () => { const s = await state(); if (s.running) seen.push(s.running.percent); return s.running === null && s.notCleaned === 0; }, 10000);
    assert.ok(seen.every((p) => p >= 0 && p <= 100));
    const s = await state();
    assert.ok(s.scans.every((x) => x.denoiseLevel === 'mild' && x.denoisedAt));
    assert.equal((await master.post(`/api/projects/${project.id}/denoise`, { level: 'mild', scope: 'new' })).status, 409);
  });

  it('a new upload is not cleaned yet; "new" cleans only it, "all" cleans everything again', async () => {
    const fresh = await upload();
    let s = await state();
    assert.equal(s.notCleaned, 1);
    assert.equal(s.scans.find((x) => x.id === fresh.id).denoisedAt, null);
    const r = await master.post(`/api/projects/${project.id}/denoise`, { level: 'medium', scope: 'new' });
    assert.deepEqual(r.data.scanIds, [fresh.id]);
    await waitFor(async () => (await state()).notCleaned === 0 && (await state()).running === null, 10000);
    s = await state();
    assert.equal(s.scans.find((x) => x.id === fresh.id).denoiseLevel, 'medium');
    const all = await master.post(`/api/projects/${project.id}/denoise`, { level: 'mild', scope: 'all' });
    assert.equal(all.data.scanIds.length, 3);
    await waitFor(async () => (await state()).running === null, 10000);
  });

  it('"chosen" cleans exactly the scans picked (e.g. the rest of a run a restart cut short)', async () => {
    const ids = (await state()).scans.map((x) => x.id);
    assert.equal((await master.post(`/api/projects/${project.id}/denoise`, { level: 'strong', scope: 'chosen' })).status, 400);
    assert.equal((await master.post(`/api/projects/${project.id}/denoise`, { level: 'strong', scope: 'chosen', scanIds: [99999] })).status, 400);
    const r = await master.post(`/api/projects/${project.id}/denoise`, { level: 'strong', scope: 'chosen', scanIds: [ids[1]] });
    assert.equal(r.status, 202, JSON.stringify(r.data));
    assert.deepEqual(r.data.scanIds, [ids[1]]);
    await waitFor(async () => (await state()).running === null, 10000);
    const s = await state();
    assert.deepEqual(s.scans.map((x) => x.denoiseLevel), ['mild', 'strong', 'mild']);
  });
});
