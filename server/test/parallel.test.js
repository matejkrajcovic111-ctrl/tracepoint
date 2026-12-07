// The heavy "octree → LAS" step on several CPU cores: worker threads each read their share of the octree's nodes,
// filter them and write their own LAS part (PotreeConverter takes several input files). Same result as one thread.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { denoiseOctreeToLas } from '../lib/denoise.js';
import { denoiseOctreeParallel, filterOctreeParallel, jobWorkers, machine } from '../lib/parallel.js';
import { readLas, writeTinyOctree } from './helpers.js';

const ORIGIN = [-487500, -1212700, 250];
const xsOf = (files) => files.flatMap((f) => readLas(f).pts.map((p) => Math.round(p.xyz[0] + 487500))).sort((a, b) => a - b);

for (const encoding of ['DEFAULT', 'BROTLI']) {
  describe(`filterOctreeParallel (${encoding})`, () => {
    let dir;
    before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-par-')); writeTinyOctree(dir, { encoding }); });
    after(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('keeps everything with no filter, split over the workers, every point once', async () => {
      const r = await filterOctreeParallel({ dir, out: path.join(dir, 'all.las'), spec: {}, workers: 3 });
      assert.deepEqual({ kept: r.kept, total: r.total, corrupt: r.corrupt }, { kept: 30, total: 30, corrupt: 0 });
      assert.ok(r.files.length >= 2, `used ${r.files.length} part(s)`);
      assert.deepEqual(xsOf(r.files), [...Array(30).keys()]);
      const p7 = r.files.flatMap((f) => readLas(f).pts).find((p) => Math.round(p.xyz[0] + 487500) === 7);
      assert.deepEqual(p7.xyz, [-487493, -1212690, 255]); // national-grid coordinates come back exactly
      assert.deepEqual(p7.rgb, [7, 14, 21]);
    });

    it('applies deletions (remove box) and a work-area outline, like the one-thread version', async () => {
      const deletions = [{ mode: 'remove', shape: { box: { center: [-487500 + 9.5, -1212690, 255], size: [10, 2, 2], yaw: 0 } } }];
      const r = await filterOctreeParallel({ dir, out: path.join(dir, 'del.las'), spec: { deletions, origin: ORIGIN }, workers: 2 });
      assert.equal(r.kept, 20);
      assert.deepEqual(xsOf(r.files), [0, 1, 2, 3, 4, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29]);
      const area = [[-487500 - 1, -1212700], [-487500 + 19.5, -1212700], [-487500 + 19.5, -1212680], [-487500 - 1, -1212680]];
      const both = await filterOctreeParallel({ dir, out: path.join(dir, 'area.las'), spec: { deletions, origin: ORIGIN, area }, workers: 2 });
      assert.deepEqual(xsOf(both.files), [0, 1, 2, 3, 4, 15, 16, 17, 18, 19]);
    });

    it('drops empty parts and reports progress up to 1', async () => {
      const seen = [];
      const keepAll = [{ mode: 'keep', shape: { box: { center: [-487500 + 2, -1212690, 255], size: [3, 2, 2], yaw: 0 } } }];
      const r = await filterOctreeParallel({ dir, out: path.join(dir, 'few.las'), spec: { deletions: keepAll, origin: ORIGIN }, workers: 3, onProgress: (f) => seen.push(f) });
      assert.deepEqual(xsOf(r.files), [1, 2, 3]);
      for (const f of r.files) assert.ok(readLas(f).n > 0, 'no empty LAS goes to the converter');
      assert.equal(seen.at(-1), 1);
      assert.ok(seen.every((v, i) => i === 0 || v >= seen[i - 1]), 'progress never goes back');
    });
  });
}

describe('filterOctreeParallel stopping', () => {
  it('an error thrown by onProgress (Stop) ends the workers and comes back to the caller', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-par-stop-'));
    try {
      writeTinyOctree(dir);
      class Stopped extends Error {}
      await assert.rejects(
        filterOctreeParallel({ dir, out: path.join(dir, 's.las'), spec: {}, workers: 2, onProgress: () => { throw new Stopped('stop'); } }),
        (e) => e instanceof Stopped,
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('denoiseOctreeParallel', () => {
  let dir;
  before(async () => {
    const { noisyPoints, writePointsOctree } = await import('./denoise.test.js');
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-par-noise-'));
    writePointsOctree(dir, noisyPoints().pts, 4); // the patch spread over 4 nodes: the workers must share one grid
  });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  for (const level of ['mild', 'medium', 'strong']) {
    it(`${level}: exactly the points the one-thread cleaning keeps, counted across the workers`, async () => {
      const one = await denoiseOctreeToLas({ dir, out: path.join(dir, `one-${level}.las`), level });
      const seen = [];
      const par = await denoiseOctreeParallel({ dir, out: path.join(dir, `par-${level}.las`), level, workers: 3, onProgress: (f) => seen.push(f) });
      assert.deepEqual({ kept: par.kept, total: par.total }, { kept: 400, total: 403 });
      assert.equal(one.kept, 400);
      const key = (files) => files.flatMap((f) => readLas(f).pts.map((p) => p.xyz.join())).sort();
      assert.deepEqual(key(par.files), key([path.join(dir, `one-${level}.las`)]));
      assert.ok(par.files.length >= 2, `used ${par.files.length} part(s)`);
      assert.ok(seen.some((f) => f <= 0.5) && seen.at(-1) === 1, 'progress covers both passes');
    });
  }

  it('refuses an unknown strength', async () => {
    await assert.rejects(denoiseOctreeParallel({ dir, out: path.join(dir, 'x.las'), level: 'nuclear' }), /strength/);
  });
});

describe('workers for a heavy job, from the machine', () => {
  const GB = 2 ** 30;
  it('all cores but the reserved ones when memory is plenty', () => {
    assert.equal(jobWorkers({ reserveCores: 2 }, { cores: 16, availBytes: 64 * GB }), 14);
    assert.equal(jobWorkers({ reserveCores: 1 }, { cores: 16, availBytes: 64 * GB }), 15);
  });
  it('fewer when memory runs short (2 GB kept back for the server and the system)', () => {
    assert.equal(jobWorkers({ reserveCores: 2, perWorkerBytes: GB }, { cores: 16, availBytes: 5 * GB }), 3);
  });
  it('never fewer than one', () => {
    assert.equal(jobWorkers({ reserveCores: 2 }, { cores: 1, availBytes: 64 * GB }), 1);
    assert.equal(jobWorkers({ reserveCores: 2 }, { cores: 16, availBytes: 0 }), 1);
  });
  it('reads this machine', () => {
    const m = machine();
    assert.ok(m.cores >= 1 && m.availBytes > 0);
  });
});

