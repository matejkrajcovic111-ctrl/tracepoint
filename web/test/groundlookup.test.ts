import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { groundZAt, STREET_VIEW_MAX_HEIGHT, streetViewAllowed } from '../src/viewer/groundlookup.ts';

describe('groundZAt', () => {
  // 3 × 2 cells of 2 m from (10, 20); row-major from the south-west, as ground.bin.
  const grid = { x0: 10, y0: 20, cell: 2, nx: 3, ny: 2, heights: new Float32Array([1, 2, 3, 4, 5, 6]) };

  it('reads the cell under a point', () => {
    assert.equal(groundZAt(grid, 10.5, 20.5), 1);
    assert.equal(groundZAt(grid, 15.9, 21.9), 3);
    assert.equal(groundZAt(grid, 12.1, 23.9), 5);
  });

  it('gives null outside the grid and for empty cells', () => {
    assert.equal(groundZAt(grid, 9.9, 21), null);
    assert.equal(groundZAt(grid, 11, 24.1), null);
    assert.equal(groundZAt({ ...grid, heights: new Float32Array([NaN, 2, 3, 4, 5, 6]) }, 10.5, 20.5), null);
  });
});

describe('streetViewAllowed', () => {
  it('allows Street View near the ground only', () => {
    assert.equal(streetViewAllowed(2), true);
    assert.equal(streetViewAllowed(STREET_VIEW_MAX_HEIGHT), true);
    assert.equal(streetViewAllowed(STREET_VIEW_MAX_HEIGHT + 0.1), false);
    assert.equal(streetViewAllowed(null), true); // unknown (nothing in view): do not block
  });
});
