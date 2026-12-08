// Contours: lines of equal height traced over a grid of ground heights (marching squares), chained into polylines.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { contourLevels, traceContours } from '../lib/contours.js';

/** A grid of heights z(x, y) at cell centres over [0, n·cell)². */
function grid(n, cell, z) {
  const values = new Float64Array(n * n);
  for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) values[iy * n + ix] = z((ix + 0.5) * cell, (iy + 0.5) * cell);
  return { values, nx: n, ny: n, x0: 0, y0: 0, cell };
}

describe('contours', () => {
  it('levels: every multiple of the interval inside the height range', () => {
    assert.deepEqual(contourLevels(0.3, 2.1, 0.5), [0.5, 1, 1.5, 2]);
    assert.deepEqual(contourLevels(250.02, 250.4, 0.5), []);
  });

  it('a cone gives closed rings at the right radius', () => {
    // Height 3 at the centre (10, 10), falling 0.6 m per metre.
    const g = grid(100, 0.2, (x, y) => 3 - 0.6 * Math.hypot(x - 10, y - 10));
    const lines = traceContours(g, [1, 2]);
    assert.equal(lines.length, 2);
    for (const l of lines) {
      assert.ok(l.closed, 'a ring');
      const r = (3 - l.z) / 0.6;
      for (const [x, y] of l.v) assert.ok(Math.abs(Math.hypot(x - 10, y - 10) - r) < 0.05, `${l.z}: ${Math.hypot(x - 10, y - 10)} vs ${r}`);
    }
  });

  it('a slope gives one open line per level, from edge to edge, straight (few vertices after simplifying)', () => {
    const g = grid(50, 0.2, (x) => 0.5 * x);
    const lines = traceContours(g, [1, 2, 3]);
    assert.equal(lines.length, 3);
    for (const l of lines) {
      assert.equal(l.closed, false);
      assert.ok(l.v.length <= 4, String(l.v.length));
      for (const [x] of l.v) assert.ok(Math.abs(x - 2 * l.z) < 0.01);
    }
  });

  it('cells without a height (outside the outline) end the lines there', () => {
    const g = grid(50, 0.2, (x, y) => (y > 5 ? NaN : 0.5 * x));
    const lines = traceContours(g, [2]);
    assert.equal(lines.length, 1);
    assert.ok(lines[0].v.every(([, y]) => y <= 5.01));
  });
});
