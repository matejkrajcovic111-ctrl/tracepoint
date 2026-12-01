// The shared transcoder of PotreeConverter BROTLI nodes back to DEFAULT records (server and viewer use it).
import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';
import { brotliToRecords } from '../../shared/potree-brotli.js';
import { brotliColumns, encodeBrotliNode } from './brotli-encode.js';
import { pointsBuf, TINY_META } from './helpers.js';

const ATTRS = TINY_META.attributes.map((a) => ({ name: a.name, size: a.size }));
const BPP = ATTRS.reduce((s, a) => s + a.size, 0);
const decode = (records, n) => brotliToRecords(new Uint8Array(zlib.brotliDecompressSync(encodeBrotliNode(records, ATTRS, n))), ATTRS, n);

/** One record with the given position ints and rgb, other attributes from point 3 of the tiny cloud. */
function record(pos, rgb) {
  const r = pointsBuf(3, 4);
  pos.forEach((v, k) => r.writeInt32LE(v, 4 * k));
  rgb.forEach((v, k) => r.writeUInt16LE(v, 25 + 2 * k));
  return r;
}

test('round trip of the tiny points', () => {
  const recs = pointsBuf(0, 30);
  assert.deepEqual(Buffer.from(decode(recs, 30)), recs);
});

test('positions above 2^16 use the high words', () => {
  const r = record([2 ** 21 + 5, 2 ** 30 + 7, 3], [1, 2, 3]);
  assert.deepEqual(Buffer.from(decode(r, 1)), r);
});

test('rgb above 255 survives', () => {
  const r = record([1, 2, 3], [65535, 256, 1]);
  assert.deepEqual(Buffer.from(decode(r, 1)), r);
});

test('stored position is one more (PotreeConverter 2.1.2)', () => {
  // Morton code of (1, 1, 1) is 0b111 = 7, in the low words (bytes 8..15).
  const cols = brotliColumns(record([0, 0, 0], [0, 0, 0]), ATTRS, 1);
  assert.equal(cols.readBigUInt64LE(8), 7n);
  assert.equal(cols.readBigUInt64LE(0), 0n);
});

test('wrong length throws', () => {
  const cols = brotliColumns(pointsBuf(0, 2), ATTRS, 2);
  assert.throws(() => brotliToRecords(new Uint8Array(cols.subarray(1)), ATTRS, 2), /Octree node has \d+ bytes for 2 points/);
  assert.equal(BPP, 31);
});
