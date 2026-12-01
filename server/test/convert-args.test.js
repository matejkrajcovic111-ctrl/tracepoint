// Every octree the server makes is Brotli-compressed (about a quarter of the DEFAULT size).
import assert from 'node:assert/strict';
import test from 'node:test';
import { converterArgs } from '../lib/convert.js';

test('converter is asked for BROTLI', () => {
  assert.deepEqual(converterArgs(['/u/a.las'], '/o'), ['/u/a.las', '-o', '/o', '--encoding', 'BROTLI']);
});
