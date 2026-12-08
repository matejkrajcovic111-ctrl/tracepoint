// Automatic ground classification: a sloping street with a building and a car on it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { CLASS } from '../lib/classes.js';
import { classifyGroundToLas, GroundModel } from '../lib/ground.js';
import { O, writePointsOctree } from './denoise.test.js';
import { readLas } from './helpers.js';

/** A 30 m x 30 m street rising 5 % in x (points 0.25 m apart), a 6 m x 6 m x 4 m building and a 2 m x 4 m x 1.5 m car. */
function street() {
  const pts = [], kind = [];
  const ground = (x) => 0.05 * x;
  const put = (x, y, z, k) => { pts.push([O[0] + x, O[1] + y, O[2] + z]); kind.push(k); };
  for (let x = 0; x <= 30; x += 0.25) for (let y = 0; y <= 30; y += 0.25) {
    const inBuilding = x >= 5 && x <= 11 && y >= 5 && y <= 11;
    if (!inBuilding) put(x, y, ground(x) + 0.02 * Math.sin(7 * x + 3 * y), 'ground'); // a little scanner noise
  }
  for (let x = 5; x <= 11; x += 0.25) for (let z = 0.25; z <= 4; z += 0.25) { put(x, 5, ground(x) + z, 'object'); put(x, 11, ground(x) + z, 'object'); }
  for (let x = 5; x <= 11; x += 0.25) for (let y = 5; y <= 11; y += 0.25) put(x, y, ground(5) + 4, 'object'); // roof
  for (let x = 20; x <= 22; x += 0.2) for (let y = 15; y <= 19; y += 0.2) put(x, y, ground(x) + 1.5, 'object'); // car roof
  for (let x = 20; x <= 22; x += 0.2) for (let z = 0.4; z <= 1.5; z += 0.2) { put(x, 15, ground(x) + z, 'object'); put(x, 19, ground(x) + z, 'object'); }
  return { pts, kind };
}

const key = (xyz) => xyz.slice(0, 3).map((v, k) => Math.round((v - O[k]) * 1000)).join(',');
/** The classes of the points of the LAS parts by position, sorted (the parts hold the points in any order; a wall
 *  and a roof may share a position). */
function classesByPoint(files) {
  const m = new Map();
  for (const f of files) for (const p of readLas(f).pts) { const k = key(p.xyz); m.set(k, [...(m.get(k) ?? []), p.cls & 31].sort()); }
  return m;
}
const all = (m) => [...m.values()].flat();

describe('ground model', () => {
  it('finds the sloping street as ground and the building and car as above it', () => {
    const { pts, kind } = street();
    const g = new GroundModel([O[0], O[1]], [O[0] + 30, O[1] + 30]);
    for (const [x, y, z] of pts) g.addMin(x, y, z);
    g.build();
    let groundOk = 0, groundN = 0, objOk = 0, objN = 0;
    pts.forEach(([x, y, z], i) => {
      const isGround = g.isGround(x, y, z);
      if (kind[i] === 'ground') { groundN++; if (isGround) groundOk++; } else { objN++; if (!isGround) objOk++; }
    });
    assert.ok(groundOk / groundN > 0.99, `ground found ${groundOk}/${groundN}`);
    // Only the lowest bit of a wall or a car (within the tolerance) may count as ground.
    assert.ok(objOk / objN > 0.95, `objects kept off the ground ${objOk}/${objN}`);
  });

  it('keeps big grids in bounds: the cell grows instead of the memory', () => {
    const g = new GroundModel([0, 0], [20000, 20000]);
    assert.ok(g.nx * g.ny <= 16_000_000);
  });
});

describe('ground classification of a scan', () => {
  let dir;
  before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-ground-')); writePointsOctree(dir, street().pts, 4); });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('writes every point with ground (2) or unassigned (1), in LAS parts, and reports progress', async () => {
    const seen = [];
    const r = await classifyGroundToLas({ dir, out: path.join(dir, 'classified.las'), workers: 3, onProgress: (f) => seen.push(f) });
    const { pts, kind } = street();
    assert.equal(r.total, kind.length);
    assert.equal(r.kept, kind.length);
    assert.ok(r.files.length >= 2, `used ${r.files.length} part(s)`);
    const cls = classesByPoint(r.files);
    assert.equal(all(cls).length, kind.length);
    assert.ok(all(cls).every((c) => c === CLASS.ground || c === CLASS.unassigned));
    const right = pts.filter((p, i) => (kind[i] === 'ground') === cls.get(key(p)).includes(CLASS.ground)).length;
    assert.ok(right / pts.length > 0.98, `${right}/${pts.length}`);
    assert.equal(r.ground, all(cls).filter((c) => c === CLASS.ground).length);
    assert.ok(seen.length && seen.every((f) => f >= 0 && f <= 1));
    assert.ok(seen.every((v, i) => i === 0 || v >= seen[i - 1]), 'progress never goes back');
  });

  it('on several cores, every point gets the same class as on one', async () => {
    const one = await classifyGroundToLas({ dir, out: path.join(dir, 'one.las'), workers: 1 });
    const many = await classifyGroundToLas({ dir, out: path.join(dir, 'many.las'), workers: 4 });
    assert.equal(many.ground, one.ground);
    assert.deepEqual(classesByPoint(many.files), classesByPoint(one.files));
  });

  it('keeps classes above ground (a building class stays a building)', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-ground-keep-'));
    try {
      const pts = street().pts.map(([x, y, z], i) => [x, y, z, i % 10 === 0 ? CLASS.building : 0]);
      writePointsOctree(d, pts, 2);
      const r = await classifyGroundToLas({ dir: d, out: path.join(d, 'c.las'), workers: 2 });
      const cls = classesByPoint(r.files);
      assert.equal(all(cls).filter((c) => c === CLASS.building).length, pts.filter((_, i) => i % 10 === 0).length);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
});
