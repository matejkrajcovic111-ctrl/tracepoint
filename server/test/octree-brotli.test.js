// The server reads BROTLI octrees (PotreeConverter --encoding BROTLI) exactly like DEFAULT ones: same records for
// cleaning, area cuts and LAS writing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { filterOctreeToLas } from '../lib/clean.js';
import { forEachNode, readMetadata } from '../lib/octree.js';
import { readLas, writeTinyOctree } from './helpers.js';

const records = async (dir, touches = null) => {
  const meta = await readMetadata(dir);
  const out = [];
  await forEachNode(dir, meta, (buf, n) => { out.push([Buffer.from(buf), n]); }, () => {}, touches);
  return out;
};

describe('BROTLI octrees on the server', () => {
  let root, plain, br;
  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-br-'));
    plain = path.join(root, 'default'); br = path.join(root, 'brotli');
    fs.mkdirSync(plain); fs.mkdirSync(br);
    writeTinyOctree(plain);
    writeTinyOctree(br, { encoding: 'BROTLI' });
  });
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  it('the BROTLI nodes really are compressed', () => {
    assert.notEqual(fs.statSync(path.join(br, 'octree.bin')).size, fs.statSync(path.join(plain, 'octree.bin')).size);
  });

  it('same records from both encodings', async () => {
    assert.deepEqual(await records(br), await records(plain));
  });

  it('cleaning a BROTLI octree writes the same LAS', async () => {
    const a = path.join(root, 'a.las'), b = path.join(root, 'b.las');
    const ra = await filterOctreeToLas({ dir: plain, out: a, keep: () => true });
    const rb = await filterOctreeToLas({ dir: br, out: b, keep: () => true });
    assert.deepEqual(rb, ra);
    assert.equal(rb.kept, 30);
    assert.deepEqual(readLas(b).pts, readLas(a).pts);
  });

  it('touches skips BROTLI nodes too', async () => {
    const meta = JSON.parse(fs.readFileSync(path.join(br, 'metadata.json'), 'utf8'));
    meta.boundingBox = { min: [-487500, -1212700, 250], max: [-487400, -1212600, 350] };
    fs.writeFileSync(path.join(br, 'metadata.json'), JSON.stringify(meta));
    assert.deepEqual(await records(br, () => false), []);
  });

  it('unknown encoding is refused', async () => {
    const meta = JSON.parse(fs.readFileSync(path.join(br, 'metadata.json'), 'utf8'));
    fs.writeFileSync(path.join(br, 'metadata.json'), JSON.stringify({ ...meta, encoding: 'FOO' }));
    await assert.rejects(readMetadata(br), { message: 'Octree encoding FOO is not supported.' });
  });
});
