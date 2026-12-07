// Point labels and measurement tags piled up where points are dense. Labels come nearest-first; one whose box on
// screen would overlap a label already kept is left out (zoom in and it shows).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { declutter } from '../src/cad/declutter.ts';

const box = (x: number, y: number, w = 40, hh = 14) => ({ x0: x, y0: y, x1: x + w, y1: y + hh });

describe('declutter', () => {
  it('the first (nearest) label is always kept; one overlapping it is left out', () => {
    assert.deepEqual(declutter([box(0, 0), box(20, 5)]), [true, false]);
  });
  it('labels side by side, not overlapping, are all kept', () => {
    assert.deepEqual(declutter([box(0, 0), box(41, 0), box(0, 15)]), [true, true, true]);
  });
  it('a label left out does not block others', () => {
    assert.deepEqual(declutter([box(0, 0), box(30, 0), box(45, 0)]), [true, false, true]);
  });
  it('off-screen labels (null) are left out', () => {
    assert.deepEqual(declutter([null, box(0, 0)]), [false, true]);
  });
  it('far apart labels in large numbers stay quick and all kept', () => {
    const many = Array.from({ length: 5000 }, (_, i) => box((i % 100) * 50, Math.floor(i / 100) * 20));
    const t0 = performance.now();
    assert.ok(declutter(many).every(Boolean));
    assert.ok(performance.now() - t0 < 50);
  });
});
