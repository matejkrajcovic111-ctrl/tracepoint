// The ground surface of a scan for the viewer's "height above ground" colouring: built once in the background,
// kept beside the scan, rebuilt when the scan's octree changes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { computeGroundGrid, createGroundGrids, decodeGrid, encodeGrid, GRID_FILE } from '../lib/groundgrid.js';
import { O, writePointsOctree } from './denoise.test.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-groundgrid-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** A 20 m x 10 m street rising 5 % in x, with a 4 m x 4 m x 3 m box on it. */
function streetOctree(dir, parts = 3) {
  fs.mkdirSync(dir, { recursive: true });
  const pts = [];
  for (let x = 0; x <= 20; x += 0.25) for (let y = 0; y <= 10; y += 0.25) {
    if (!(x >= 8 && x <= 12 && y >= 3 && y <= 7)) pts.push([O[0] + x, O[1] + y, O[2] + 0.05 * x]);
  }
  for (let x = 8; x <= 12; x += 0.25) for (let y = 3; y <= 7; y += 0.25) pts.push([O[0] + x, O[1] + y, O[2] + 0.05 * x + 3]);
  writePointsOctree(dir, pts, parts);
}

const at = (g, x, y) => {
  const i = Math.min(g.nx - 1, Math.floor((x - g.x0) / g.cell)), j = Math.min(g.ny - 1, Math.floor((y - g.y0) / g.cell));
  return g.z0 + g.heights[j * g.nx + i];
};

describe('computeGroundGrid', () => {
  const dir = path.join(tmp, 'street');
  streetOctree(dir);

  it('follows the sloping street, also under the box', async () => {
    const g = await computeGroundGrid(dir);
    assert.equal(g.cell, 0.5);
    assert.equal(g.heights.length, g.nx * g.ny);
    for (const [x, y] of [[2, 2], [18, 8], [10, 5]]) {
      const want = O[2] + 0.05 * x;
      assert.ok(Math.abs(at(g, O[0] + x, O[1] + y) - want) < 0.15, `ground at ${x},${y}: ${at(g, O[0] + x, O[1] + y)} vs ${want}`);
    }
    assert.ok(g.heights.every(Number.isFinite), 'no holes');
  });

  it('the same grid on several cores as on one', async () => {
    const one = await computeGroundGrid(dir, undefined, { workers: 1 });
    const many = await computeGroundGrid(dir, undefined, { workers: 3 });
    assert.deepEqual(many, one);
  });

  it('keeps the grid small enough for a texture: coarser cells instead', async () => {
    const g = await computeGroundGrid(dir, 8);
    assert.ok(g.nx <= 8 && g.ny <= 8, `${g.nx} x ${g.ny}`);
    assert.ok(g.cell > 0.5);
    assert.ok(Math.abs(at(g, O[0] + 2, O[1] + 2) - (O[2] + 0.1)) < 0.3);
  });
});

describe('encode / decode', () => {
  it('round-trips the grid and its octree version', () => {
    const grid = { x0: O[0], y0: O[1], z0: O[2], cell: 0.5, nx: 2, ny: 3, heights: Float32Array.from([0, 0.5, 1, 1.5, 2, 2.5]) };
    const back = decodeGrid(encodeGrid(grid, 'v20261129'));
    assert.equal(back.version, 'v20261129');
    assert.deepEqual({ ...back, heights: [...back.heights] }, { ...grid, version: 'v20261129', heights: [0, 0.5, 1, 1.5, 2, 2.5] });
  });
});

describe('createGroundGrids', () => {
  const grid = { x0: 0, y0: 0, z0: 0, cell: 1, nx: 1, ny: 1, heights: Float32Array.from([7]) };
  const scan = (id, version) => ({ id, dir: path.join(tmp, `scan${id}`), version });

  it('builds in the background, one scan at a time, then serves the saved grid', async () => {
    const calls = [];
    let running = 0, most = 0;
    const grids = createGroundGrids({
      build: async (dir) => { calls.push(dir); running++; most = Math.max(most, running); await new Promise((r) => setTimeout(r, 20)); running--; return grid; },
    });
    const a = scan(1, 'v1'), b = scan(2, 'v1');
    for (const s of [a, b]) fs.mkdirSync(s.dir, { recursive: true });
    assert.equal(grids.get(a).status, 'building');
    assert.equal(grids.get(b).status, 'building');
    assert.equal(grids.get(a).status, 'building', 'asking again does not start a second build');
    await grids.idle();
    assert.equal(most, 1);
    assert.deepEqual(calls, [a.dir, b.dir]);
    const r = grids.get(a);
    assert.equal(r.status, 'ready');
    assert.equal(decodeGrid(r.data).heights[0], 7);
    assert.ok(fs.existsSync(path.join(a.dir, GRID_FILE)));
  });

  it('rebuilds when the octree changed, and reports a failed build', async () => {
    let fail = false;
    const grids = createGroundGrids({ build: async () => { if (fail) throw new Error('octree unreadable'); return grid; } });
    const s = scan(3, 'v1');
    fs.mkdirSync(s.dir, { recursive: true });
    grids.get(s);
    await grids.idle();
    assert.equal(grids.get(s).status, 'ready');
    fail = true;
    assert.equal(grids.get({ ...s, version: 'v2' }).status, 'building');
    await grids.idle();
    const r = grids.get({ ...s, version: 'v2' });
    assert.equal(r.status, 'failed');
    assert.match(r.error, /octree unreadable/);
  });
});
