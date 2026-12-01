// Point cloud export: one LAS (or LAZ) from one or several scans, all points or those inside a box / a work area,
// all classes or chosen ones; national-grid coordinates, full resolution.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { spawnSync } from 'node:child_process';
import { exportPointsToLas, lasToLaz } from '../lib/pointexport.js';
import { O, writePointsOctree } from './denoise.test.js';
import { readLas } from './helpers.js';

/** 100 points on a line x = 0..9.9 m, z = 0 (first half) or 3 m (second half). */
const line = () => Array.from({ length: 100 }, (_, i) => [O[0] + i * 0.1, O[1] + 5, O[2] + (i < 50 ? 0 : 3)]);

describe('point cloud export', () => {
  let root, a, b;
  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-export-'));
    a = path.join(root, 'a'); b = path.join(root, 'b');
    fs.mkdirSync(a); fs.mkdirSync(b);
    writePointsOctree(a, line());
    // Scan b: the same line, but its octree has another offset (1 km east): merging must re-quantise it.
    writePointsOctree(b, line());
    const m = JSON.parse(fs.readFileSync(path.join(b, 'metadata.json'), 'utf8'));
    m.offset = [m.offset[0] + 1000, m.offset[1], m.offset[2]];
    const pos = m.attributes.find((x) => x.name === 'position');
    pos.min = [pos.min[0] + 1000, pos.min[1], pos.min[2]]; pos.max = [pos.max[0] + 1000, pos.max[1], pos.max[2]];
    fs.writeFileSync(path.join(b, 'metadata.json'), JSON.stringify(m));
  });
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  it('writes every point of a scan with its national-grid coordinates', async () => {
    const out = path.join(root, 'one.las');
    const seen = [];
    const r = await exportPointsToLas({ dirs: [a], out, onProgress: (f) => seen.push(f) });
    assert.equal(r.points, 100);
    const las = readLas(out);
    assert.equal(las.n, 100);
    line().forEach((p, i) => p.forEach((v, k) => assert.ok(Math.abs(las.pts[i].xyz[k] - v) < 0.0006)));
    assert.ok(seen.at(-1) === 1);
  });

  it('merges several scans into one file, each point where it is', async () => {
    const out = path.join(root, 'two.las');
    const r = await exportPointsToLas({ dirs: [a, b], out });
    assert.equal(r.points, 200);
    const las = readLas(out);
    const east = las.pts.filter((p) => p.xyz[0] > O[0] + 500);
    assert.equal(east.length, 100);
    line().forEach((p, i) => assert.ok(Math.abs(east[i].xyz[0] - (p[0] + 1000)) < 0.0006, `${east[i].xyz[0]} vs ${p[0] + 1000}`));
    assert.ok(Math.abs(las.max[0] - (O[0] + 1000 + 9.9)) < 0.001);
  });

  it('keeps only the points inside (a box or a work area) and of the chosen classes', async () => {
    const out = path.join(root, 'cut.las');
    const inside = (x) => x >= O[0] + 2 && x <= O[0] + 3.05;
    const r = await exportPointsToLas({ dirs: [a], out, inside });
    assert.equal(r.points, 11);
    // The test octree's points are class 0; choosing class 2 only leaves none, class 0 all of them.
    assert.equal((await exportPointsToLas({ dirs: [a], out, classes: [2] })).points, 0);
    assert.equal((await exportPointsToLas({ dirs: [a], out, classes: [0, 2] })).points, 100);
  });

  // Needs a Python with laspy and lazrs (the server has one, set up by install.sh): TP_PYTHON, else python3 / python.
  const python = [process.env.TP_PYTHON, 'python3', 'python'].filter(Boolean)
    .find((p) => spawnSync(p, ['-c', 'import laspy, lazrs'], { stdio: 'ignore' }).status === 0);
  it('compresses to LAZ, the same points', { skip: python ? false : 'no Python with laspy and lazrs here' }, async () => {
    const las = path.join(root, 'z.las'), laz = path.join(root, 'z.laz');
    await exportPointsToLas({ dirs: [a, b], out: las });
    const seen = [];
    await lasToLaz({ python, script: path.resolve('tools/las2laz.py'), src: las, dst: laz, onProgress: (f) => seen.push(f) });
    const head = fs.readFileSync(laz).subarray(0, 227);
    assert.equal(head.toString('ascii', 0, 4), 'LASF');
    assert.equal(head.readUInt32LE(107), 200);
    assert.ok(head[104] & 0x80, 'compressed point format');
    assert.ok(fs.statSync(laz).size < fs.statSync(las).size);
    assert.equal(seen.at(-1), 1);
  });

  it('says why when LAZ compression cannot run', async () => {
    await assert.rejects(lasToLaz({ python: 'no-such-python-here', script: 'x.py', src: 'a', dst: 'b' }), /could not start/);
  });
});
