// Cutting an area reads only the octree nodes whose box touches it (disk load on big scans), and the converter
// runs at low CPU and disk priority.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { filterOctreeToLas } from '../lib/clean.js';
import { lowPriority } from '../lib/convert.js';
import { readNodes } from '../lib/octree.js';
import { readLas, TINY_META } from './helpers.js';

const BPP = 31;
const META = {
  ...TINY_META, points: 8, offset: [0, 0, 0],
  boundingBox: { min: [0, 0, 0], max: [8, 8, 8] },
  hierarchy: { firstChunkSize: 3 * 22, stepSize: 4, depth: 1 },
  attributes: TINY_META.attributes.map((a) => (a.name === 'position' ? { ...a, min: [1, 1, 1], max: [7, 7, 7] } : a)),
};
const pts = (list) => {
  const b = Buffer.alloc(list.length * BPP);
  list.forEach(([x, y, z], i) => { b.writeInt32LE(x * 1000, i * BPP); b.writeInt32LE(y * 1000, i * BPP + 4); b.writeInt32LE(z * 1000, i * BPP + 8); });
  return b;
};
const rec = (type, mask, n, off, size) => {
  const b = Buffer.alloc(22);
  b[0] = type; b[1] = mask; b.writeUInt32LE(n, 2); b.writeBigInt64LE(BigInt(off), 6); b.writeBigInt64LE(BigInt(size), 14);
  return b;
};

describe('octree nodes outside an area are not read', () => {
  let dir;
  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-skip-'));
    // Root (two points), child 0 = the low corner box 0..4, child 7 = the high corner box 4..8 (behind a proxy).
    const root = pts([[1, 1, 1], [7, 7, 7]]), low = pts([[1, 2, 1], [2, 1, 1]]), high = pts([[6, 6, 6], [7, 6, 6], [6, 7, 7], [7, 7, 6]]);
    fs.writeFileSync(path.join(dir, 'octree.bin'), Buffer.concat([root, low, high]));
    const chunk2 = rec(1, 0, 4, root.length + low.length, high.length);
    fs.writeFileSync(path.join(dir, 'hierarchy.bin'), Buffer.concat([
      rec(0, 0b1000_0001, 2, 0, root.length), rec(1, 0, 2, root.length, low.length), rec(2, 0, 0, 3 * 22, chunk2.length), chunk2]));
    fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify(META));
  });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('gives every node its box and skips the ones that do not touch', async () => {
    assert.deepEqual((await readNodes(dir, META)).map((n) => n.numPoints), [2, 2, 4]);
    const low = (min, max) => min[0] <= 3 && min[1] <= 3;
    assert.deepEqual((await readNodes(dir, META, low)).map((n) => n.numPoints), [2, 2]);
  });

  it('cuts an area reading only the touching nodes, with bytes in the progress', async () => {
    const out = path.join(dir, 'cut.las');
    const seen = [];
    const r = await filterOctreeToLas({
      dir, out, keep: (x, y) => x <= 3 && y <= 3, touches: (min) => min[0] <= 3 && min[1] <= 3,
      onProgress: (f, done, total) => seen.push([f, done, total]),
    });
    assert.equal(r.total, 4); // root + low corner, the high corner was never read
    assert.equal(r.kept, 3);
    assert.deepEqual(readLas(out).pts.map((p) => p.xyz.map(Math.round)), [[1, 1, 1], [1, 2, 1], [2, 1, 1]]);
    assert.deepEqual(seen.at(-1), [1, 4 * BPP, 4 * BPP]);
  });

  it('an octree without a bounding box is read whole', async () => {
    const { boundingBox, ...noBox } = META;
    assert.equal((await readNodes(dir, noBox, () => false)).length, 3);
  });

  it('the converter runs at low CPU and disk priority where the tools exist', () => {
    assert.deepEqual(lowPriority('/opt/pc', ['a.las'], () => true), ['nice', ['-n', '10', 'ionice', '-c2', '-n7', '/opt/pc', 'a.las']]);
    assert.deepEqual(lowPriority('/opt/pc', ['a.las'], (t) => t === 'nice'), ['nice', ['-n', '10', '/opt/pc', 'a.las']]);
    assert.deepEqual(lowPriority('/opt/pc', ['a.las'], () => false), ['/opt/pc', ['a.las']]);
  });
});
