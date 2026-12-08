// Volume and area (temporary measurements): opcviewer's grid (base plane through the outline, mean height per cell)
// and the server pass over the visible scans under the outline.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { cellSize, makeVolumeGrid, refine } from '../lib/volumegrid.js';
import { computeContours, computeQuantity } from '../lib/volume.js';
import { O, writePointsOctree } from './denoise.test.js';

const square = (s, z = () => 0) => [[0, 0], [s, 0], [s, s], [0, s]].map(([x, y]) => ({ x, y, z: z(x, y) }));
/** Points every `step` metres over [0, s]², height ground(x, y). */
function fill(grid, s, step, ground) {
  for (let x = step / 2; x < s; x += step) for (let y = step / 2; y < s; y += step) grid.add(x, y, ground(x, y));
}
const near = (a, b, rel) => assert.ok(Math.abs(a - b) <= Math.abs(b) * rel, `${a} vs ${b}`);

describe('volume grid (from opcviewer)', () => {
  it('a cone r=5 m, h=3 m on flat ground: pi r² h / 3 within 0.5 %', () => {
    const g = makeVolumeGrid(square(14), 0.05);
    fill(g, 14, 0.02, (x, y) => Math.max(0, 3 * (1 - Math.hypot(x - 7, y - 7) / 5)));
    const r = refine(g).result;
    near(r.above, Math.PI * 25 * 3 / 3, 0.005);
    assert.ok(r.below < 0.01);
    near(r.area, 196, 0.001);
  });

  it('a 2 m deep 4 x 4 m pit: 32 m³ below the base within 0.5 %', () => {
    const g = makeVolumeGrid(square(10), 0.05);
    fill(g, 10, 0.02, (x, y) => (x > 3 && x < 7 && y > 3 && y < 7 ? -2 : 0));
    near(refine(g).result.below, 32, 0.005);
  });

  it('the surface area of a slope 1:2 over 10 x 10 m is 100 * sqrt(1.25) m², and no volume', () => {
    const g = makeVolumeGrid(square(10, (x) => 0.5 * x), 0.05);
    fill(g, 10, 0.01, (x) => 0.5 * x);
    const r = refine(g).result;
    near(r.surface, 100 * Math.sqrt(1.25), 0.005);
    assert.ok(r.above < 0.05 && r.below < 0.05);
  });

  it('cellSize: 5 cm, finer for small outlines (at least 1 cm), coarser only when the grid would not fit', () => {
    assert.equal(cellSize(square(100)), 0.05);
    assert.equal(cellSize(square(4)), 0.01);
    assert.ok(cellSize(square(1000)) > 0.05 && cellSize(square(1000)) <= 0.5);
  });
});

describe('volume over the scans', () => {
  let root, dir;
  // A 2 x 2 x 1 m block on flat ground, points every 2.5 cm over 6 x 6 m (like a scan).
  const pts = [];
  for (let x = 0.0125; x < 6; x += 0.025) for (let y = 0.0125; y < 6; y += 0.025) {
    pts.push([O[0] + x, O[1] + y, O[2] + (x > 2 && x < 4 && y > 2 && y < 4 ? 1 : 0)]);
  }
  const outline = [[0, 0], [6, 0], [6, 6], [0, 6]].map(([x, y]) => [O[0] + x, O[1] + y, O[2]]);
  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-volume-'));
    dir = path.join(root, 's'); fs.mkdirSync(dir);
    writePointsOctree(dir, pts, 3);
  });
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  it('reads the points under the outline: the block is 4 m³, with a highlight grid', async () => {
    const r = await computeQuantity({ dirs: [dir], outline });
    near(r.above, 4, 0.03);
    assert.ok(r.below < 0.05);
    near(r.area, 36, 0.001);
    assert.equal(r.points, pts.length);
    assert.ok(r.highlight.nx > 0 && typeof r.highlight.h === 'string');
  });

  it('points pending deletion are left out (here the block: no volume)', async () => {
    const keep = (x, y) => !(x > O[0] + 2 && x < O[0] + 4 && y > O[1] + 2 && y < O[1] + 4);
    const r = await computeQuantity({ dirs: [dir], keeps: [keep], outline });
    assert.ok(r.above < 0.05, String(r.above));
  });

  it('only the classes shown count (none of these: no points)', async () => {
    const r = await computeQuantity({ dirs: [dir], classes: [2], outline });
    assert.equal(r.points, 0);
  });
});

describe('contours over the scans', () => {
  let root, dir, bare;
  // A cone, 3 m high, 5 m across the base radius, on flat ground: points every 5 cm over 14 x 14 m, classified
  // ground (2). In a corner a "tree" (class 5), 8 m high: contours are drawn over the ground only.
  const pts = [];
  for (let x = 0.025; x < 14; x += 0.06) for (let y = 0.025; y < 14; y += 0.06) {
    pts.push([O[0] + x, O[1] + y, O[2] + Math.max(0, 3 * (1 - Math.hypot(x - 7, y - 7) / 5)), 2]);
    if (x < 1.5 && y < 1.5) pts.push([O[0] + x, O[1] + y, O[2] + 8, 5]);
  }
  const outline = [[0, 0], [14, 0], [14, 14], [0, 14]].map(([x, y]) => [O[0] + x, O[1] + y, O[2]]);
  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-contours-'));
    dir = path.join(root, 's'); fs.mkdirSync(dir);
    writePointsOctree(dir, pts);
    // The same cloud never classified (class 0 everywhere).
    bare = path.join(root, 'bare'); fs.mkdirSync(bare);
    writePointsOctree(bare, pts.map(([x, y, z]) => [x, y, z, 0]));
  });

  it('only ground points count: the tree makes no rings, whatever classes are shown', async () => {
    const r = await computeContours({ dirs: [dir], outline, interval: 1 });
    for (const l of r.lines) assert.ok(Math.hypot(l.v[0][0] - O[0] - 7, l.v[0][1] - O[1] - 7) < 5, 'a line away from the cone');
    assert.ok(r.lines.every((l) => l.v[0][2] - O[2] < 3));
  });

  it('a cloud without ground points (not classified): no lines, and it says so', async () => {
    const r = await computeContours({ dirs: [bare], outline, interval: 1 });
    assert.deepEqual(r.lines, []);
    assert.equal(r.noGround, true);
  });
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  it('rings at every metre around the cone, at their real height, about where they belong', async () => {
    const r = await computeContours({ dirs: [dir], outline, interval: 1 });
    const levels = [...new Set(r.lines.map((l) => Math.round((l.v[0][2] - O[2]) * 1000) / 1000))].sort();
    assert.deepEqual(levels, [1, 2]);
    for (const l of r.lines) {
      assert.ok(l.closed);
      const want = 5 * (1 - (l.v[0][2] - O[2]) / 3);
      for (const [x, y] of l.v) assert.ok(Math.abs(Math.hypot(x - O[0] - 7, y - O[1] - 7) - want) < 0.15);
    }
  });

  it('refuses an interval that is not a positive number of metres', async () => {
    await assert.rejects(computeContours({ dirs: [dir], outline, interval: 0 }));
  });
});
