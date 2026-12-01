import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { boxContains, boxTouchesExtent, cleanOctreeToLas, validateBox } from '../lib/clean.js';
import { lasFormatFor } from '../lib/las.js';
import { readFully, readNodes } from '../lib/octree.js';
import { readLas, TINY_META as META, writeTinyOctree as writeOctree } from './helpers.js';

describe('octree → LAS cleaning', () => {
  let dir;
  before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-oct-')); writeOctree(dir); });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('finds every node, including those behind a proxy chunk', async () => {
    const nodes = await readNodes(dir, META);
    assert.deepEqual(nodes.map((n) => n.numPoints), [10, 10, 10]);
  });

  it('keeps only the points inside the box, unchanged', async () => {
    const out = path.join(dir, 'keep.las');
    // x from offset+4.5 to offset+14.5 → points 5..14
    const box = { center: [-487500 + 9.5, -1212700 + 10, 255], size: [10, 2, 2], yaw: 0 };
    const r = await cleanOctreeToLas({ dir, out, box, mode: 'keep' });
    assert.deepEqual(r, { kept: 10, total: 30, corrupt: 0 });
    const las = readLas(out);
    assert.equal(las.fmt, 3);
    assert.equal(las.rl, 34);
    assert.equal(las.n, 10);
    const xs = las.pts.map((p) => Math.round(p.xyz[0] + 487500)).sort((a, b) => a - b);
    assert.deepEqual(xs, [5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    const p7 = las.pts.find((p) => Math.round(p.xyz[0] + 487500) === 7);
    assert.deepEqual(p7.xyz, [-487493, -1212690, 255]); // national-grid coordinates come back exactly
    assert.equal(p7.intensity, 7);
    assert.equal(p7.flags, 1 | (2 << 3)); // return 1 of 2
    assert.equal(p7.cls, 6);
    assert.equal(p7.gps, 1007);
    assert.deepEqual(p7.rgb, [7, 14, 21]);
    assert.deepEqual(las.min.map((v) => Math.round(v * 1000) / 1000), [-487495, -1212690, 255]);
    assert.deepEqual(las.max.map((v) => Math.round(v * 1000) / 1000), [-487486, -1212690, 255]);
  });

  it('removes the points inside the box', async () => {
    const out = path.join(dir, 'remove.las');
    const box = { center: [-487500 + 9.5, -1212700 + 10, 255], size: [10, 2, 2], yaw: 0 };
    const r = await cleanOctreeToLas({ dir, out, box, mode: 'remove' });
    assert.deepEqual(r, { kept: 20, total: 30, corrupt: 0 });
    assert.equal(readLas(out).n, 20);
  });

  it('cleans with screen polygons too (keep: inside survives; remove: inside goes)', async () => {
    // A plain projection (w = 1): NDC = coordinates relative to the origin; x from 4.5 to 14.5 → points 5..14.
    const polygons = [{ m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], poly: [[4.5, 9], [14.5, 9], [14.5, 11], [4.5, 11]] }];
    const origin = [-487500, -1212700, 250];
    const keep = await cleanOctreeToLas({ dir, out: path.join(dir, 'pkeep.las'), polygons, origin, mode: 'keep' });
    assert.deepEqual(keep, { kept: 10, total: 30, corrupt: 0 });
    const xs = readLas(path.join(dir, 'pkeep.las')).pts.map((p) => Math.round(p.xyz[0] + 487500)).sort((a, b) => a - b);
    assert.deepEqual(xs, [5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    const remove = await cleanOctreeToLas({ dir, out: path.join(dir, 'premove.las'), polygons, origin, mode: 'remove' });
    assert.deepEqual(remove, { kept: 20, total: 30, corrupt: 0 });
  });

  it('drops points outside the scan extent (corrupt converter output)', async () => {
    const bad = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-oct-bad-'));
    try {
      writeOctree(bad);
      // Pretend point 29 (x = offset + 29) lies outside the recorded extent, like PotreeConverter's garbage records.
      const meta = JSON.parse(fs.readFileSync(path.join(bad, 'metadata.json'), 'utf8'));
      meta.attributes[0].max = [-487472, -1212690, 255];
      fs.writeFileSync(path.join(bad, 'metadata.json'), JSON.stringify(meta));
      const far = { center: [0, 0, 0], size: [1, 1, 1], yaw: 0 };
      const r = await cleanOctreeToLas({ dir: bad, out: path.join(bad, 'x.las'), box: far, mode: 'remove' });
      assert.deepEqual(r, { kept: 29, total: 30, corrupt: 1 });
    } finally {
      fs.rmSync(bad, { recursive: true, force: true });
    }
  });

  it('honours the box rotation', async () => {
    const out = path.join(dir, 'rot.las');
    // A 10 m x 2 m box rotated 90°: now 2 m along x → only points 9 and 10 (x = 9, 10 with centre 9.5).
    const box = { center: [-487500 + 9.5, -1212700 + 10, 255], size: [10, 2, 2], yaw: Math.PI / 2 };
    const r = await cleanOctreeToLas({ dir, out, box, mode: 'keep' });
    assert.equal(r.kept, 2);
  });
});

describe('readFully', () => {
  it('keeps reading when the file returns fewer bytes than asked for', async () => {
    const data = Buffer.from([...Array(100).keys()]);
    // A file handle that hands out at most 7 bytes per read, like a busy disk can.
    const fh = { read: async (buf, off, len, pos) => {
      const n = Math.max(0, Math.min(7, len, data.length - pos));
      data.copy(buf, off, pos, pos + n);
      return { bytesRead: n };
    } };
    const out = await readFully(fh, Buffer.alloc(50), 50, 30);
    assert.deepEqual([...out], [...data.subarray(30, 80)]);
    await assert.rejects(readFully(fh, Buffer.alloc(50), 50, 90), /end of file/);
  });
});

describe('box helpers', () => {
  it('validates boxes', () => {
    assert.throws(() => validateBox({ center: [0, 0], size: [1, 1, 1] }), /center/);
    assert.throws(() => validateBox({ center: [0, 0, 0], size: [1, -1, 1] }), /size/);
    assert.deepEqual(validateBox({ center: [1, 2, 3], size: [4, 5, 6] }), { center: [1, 2, 3], size: [4, 5, 6], yaw: 0 });
  });

  it('tests points in a rotated box', () => {
    const inside = boxContains({ center: [0, 0, 0], size: [10, 2, 2], yaw: Math.PI / 4 });
    assert.equal(inside(3, 3, 0), true);
    assert.equal(inside(3, -3, 0), false);
    assert.equal(inside(0, 0, 1.5), false);
  });

  it('knows which scan extents a box touches', () => {
    const box = { center: [0, 0, 0], size: [2, 2, 2], yaw: 0 };
    assert.equal(boxTouchesExtent(box, [0.5, 0.5, -5], [10, 10, 5]), true);
    assert.equal(boxTouchesExtent(box, [5, 5, -5], [10, 10, 5]), false);
  });

  it('picks the LAS point format from the attributes', () => {
    assert.equal(lasFormatFor(META), 3);
    assert.equal(lasFormatFor({ attributes: [{ name: 'position' }, { name: 'rgb' }] }), 2);
    assert.equal(lasFormatFor({ attributes: [{ name: 'position' }] }), 0);
  });
});
