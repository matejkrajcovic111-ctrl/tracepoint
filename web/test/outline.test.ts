import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { outlineSegments, perimeter2d, planArea } from '../src/cad/outline.ts';
import type { V3 } from '../src/cad/intersect.ts';

const X = -487300, Y = -1212548;
const sq: V3[] = [[X, Y, 1], [X + 4, Y, 2], [X + 4, Y + 3, 3], [X, Y + 3, 4]];

describe('outline (Volume, Area)', () => {
  it('plan area and perimeter of the closed outline, heights ignored, exact on national-grid values', () => {
    assert.ok(Math.abs(planArea(sq) - 12) < 1e-6);
    assert.ok(Math.abs(perimeter2d(sq) - 14) < 1e-6);
    assert.equal(planArea(sq.slice(0, 2)), 0);
  });

  it('the preview closes the outline through the cursor back to the first corner', () => {
    const c: V3 = [X + 2, Y + 5, 0];
    assert.deepEqual(outlineSegments(sq.slice(0, 2), c), [[sq[0], sq[1]], [sq[1], c], [c, sq[0]]]);
    assert.deepEqual(outlineSegments(sq.slice(0, 1), c), [[sq[0], c]]);
    assert.deepEqual(outlineSegments([], c), []);
  });
});
