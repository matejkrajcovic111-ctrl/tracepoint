import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lineweightPx } from '../src/cad/linetypes.ts';

describe('lineweights on screen', () => {
  it('Default and 0 draw at the usual width', () => {
    assert.equal(lineweightPx(-3), 2);
    assert.equal(lineweightPx(0), 2);
  });

  it('millimetres become pixels (96 dpi), at least 1 and at most 12', () => {
    assert.equal(lineweightPx(25), 1);
    assert.equal(lineweightPx(100), 4);
    assert.equal(lineweightPx(211), 8);
    assert.equal(lineweightPx(5), 1);
    assert.equal(lineweightPx(9999), 12);
  });
});
