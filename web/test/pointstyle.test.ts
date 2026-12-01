import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePointStyle, DEFAULT_POINT_STYLE } from '../src/cad/pointstyle.ts';

describe('point style', () => {
  it('defaults to a ball in the layer colour', () => {
    assert.deepEqual(DEFAULT_POINT_STYLE, { shape: 'ball', color: null, size: 10 });
    assert.deepEqual(normalizePointStyle(undefined), DEFAULT_POINT_STYLE);
  });

  it('keeps a valid shape, colour and size', () => {
    assert.deepEqual(normalizePointStyle({ shape: 'cross', color: '#FF8800', size: 14 }), { shape: 'cross', color: '#ff8800', size: 14 });
    assert.deepEqual(normalizePointStyle({ shape: 'ring', color: null, size: 6 }), { shape: 'ring', color: null, size: 6 });
  });

  it('replaces anything invalid with the default', () => {
    assert.deepEqual(normalizePointStyle({ shape: 'star', color: 'red', size: 99 }), { shape: 'ball', color: null, size: 24 });
    assert.deepEqual(normalizePointStyle({ size: 1 }), { shape: 'ball', color: null, size: 4 });
    assert.deepEqual(normalizePointStyle('x'), DEFAULT_POINT_STYLE);
  });
});
