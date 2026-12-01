// Automatic ground classification: a sloping street with a building and a car on it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { CLASS } from '../lib/classes.js';
import { classifyGroundToLas, GroundModel } from '../lib/ground.js';
import { O, writePointsOctree } from './denoise.test.js';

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

/** Classes of the points of a LAS 1.2 file written by LasWriter, in order. */
function lasClasses(file) {
  const b = fs.readFileSync(file);
  const start = b.readUInt32LE(96), len = b.readUInt16LE(105), n = b.readUInt32LE(107);
  return Array.from({ length: n }, (_, i) => b[start + i * len + 15] & 31);
}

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
  before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-ground-')); writePointsOctree(dir, street().pts); });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('writes every point with ground (2) or unassigned (1), and reports progress', async () => {
    const out = path.join(dir, 'classified.las');
    const seen = [];
    const r = await classifyGroundToLas({ dir, out, onProgress: (f) => seen.push(f) });
    const { kind } = street();
    assert.equal(r.total, kind.length);
    assert.equal(r.kept, kind.length);
    const cls = lasClasses(out);
    assert.equal(cls.length, kind.length);
    assert.ok(cls.every((c) => c === CLASS.ground || c === CLASS.unassigned));
    const right = cls.filter((c, i) => (kind[i] === 'ground') === (c === CLASS.ground)).length;
    assert.ok(right / cls.length > 0.98, `${right}/${cls.length}`);
    assert.equal(r.ground, cls.filter((c) => c === CLASS.ground).length);
    assert.ok(seen.length && seen.every((f) => f >= 0 && f <= 1));
  });
});
