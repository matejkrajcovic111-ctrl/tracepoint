import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { contourChange, isIndex } from '../lib/contourdraw.js';

describe('index contours', () => {
  it('every Nth interval by height (so they line up between runs), robust to float rounding', () => {
    assert.equal(isIndex(250, 0.5, 5), true);
    assert.equal(isIndex(252.5, 0.5, 5), true);
    assert.equal(isIndex(250.5, 0.5, 5), false);
    assert.equal(isIndex(0.1 * 3 * 7, 0.1, 5), false);
    assert.equal(isIndex(1.5, 0.1 * 3, 5), true);
    assert.equal(isIndex(255, 0.5, 10), true);
    assert.equal(isIndex(252.5, 0.5, 10), false);
  });
});

describe('contours drawn again', () => {
  it('replaces every earlier contour (and only contours) with the new lines, index ones on their layer', () => {
    const rows = [
      { id: 1, props: JSON.stringify({ contour: 250 }) }, { id: 2, props: JSON.stringify({ contour: 251, index: true }) },
      { id: 3, props: JSON.stringify({ code: 'OBR' }) }, { id: 4, props: JSON.stringify({ measure: true }) },
    ];
    const lines = [{ v: [[0, 0, 250], [1, 0, 250]], closed: false }, { v: [[0, 0, 250.5], [1, 0, 250.5]], closed: true }];
    const c = contourChange(rows, lines, { basic: 10, index: 11 }, 0.5, 5);
    assert.deepEqual(c.remove.map((r) => r.id), [1, 2]);
    assert.deepEqual(c.create.map((e) => [e.layerId, e.props]), [[11, { contour: 250, index: true }], [10, { contour: 250.5 }]]);
    assert.equal(c.create[1].geometry.closed, true);
    assert.equal(c.create[0].type, 'polyline');
  });
});
