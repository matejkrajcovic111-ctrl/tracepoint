import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fillerAttribute, fillKind, K, medianSpacing, neighbourPairs, SPREAD } from '../src/viewer/densify.ts';

/** A flat grid of points `step` apart: nx × ny. */
const grid = (nx: number, ny: number, step: number) => {
  const p: number[] = [];
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) p.push(x * step, y * step, 0);
  return Float32Array.from(p);
};

describe('denser display: filler points', () => {
  it('finds the typical spacing', () => {
    assert.ok(Math.abs(medianSpacing(grid(20, 20, 0.01)) - 0.01) < 1e-6);
    assert.equal(medianSpacing(Float32Array.from([0, 0, 0])), 0);
  });

  it('pairs each point with its near neighbours only, each pair once', () => {
    const pos = grid(10, 10, 0.01);
    const pairs = neighbourPairs(pos, SPREAD * 0.01);
    const seen = new Set<string>();
    for (let p = 0; p < pairs.length; p += 2) {
      const [i, j] = [pairs[p], pairs[p + 1]];
      assert.ok(i < j);
      const d = Math.hypot(pos[3 * i] - pos[3 * j], pos[3 * i + 1] - pos[3 * j + 1]);
      assert.ok(d <= SPREAD * 0.01 + 1e-6, `pair too far: ${d}`);
      assert.ok(!seen.has(`${i},${j}`)); seen.add(`${i},${j}`);
    }
    const perPoint = new Map<number, number>();
    for (let p = 0; p < pairs.length; p += 2) perPoint.set(pairs[p], (perPoint.get(pairs[p]) ?? 0) + 1);
    assert.ok([...perPoint.values()].every((c) => c <= K));
    // Two to three filler points per real one.
    const ratio = pairs.length / 2 / 100;
    assert.ok(ratio > 1.5 && ratio <= K, `ratio ${ratio}`);
  });

  it('bridges only small gaps (at most 1.6x the usual spacing) and joins few neighbours, so it does not smear', () => {
    assert.ok(SPREAD <= 1.6);
    assert.ok(K <= 3);
  });

  it('leaves lonely points alone (no filler across big gaps)', () => {
    const pos = Float32Array.from([0, 0, 0, 0.01, 0, 0, 5, 5, 5]);
    assert.deepEqual([...neighbourPairs(pos, 0.022)], [0, 1]);
  });

  it('puts filler halfway; colour and other values from the first point', () => {
    const pairs = Uint32Array.from([0, 1]);
    assert.deepEqual([...fillerAttribute(Float32Array.from([0, 0, 0, 2, 4, 6]), 3, pairs, 'mid')], [1, 2, 3]);
    assert.deepEqual([...fillerAttribute(Uint8Array.from([10, 20, 30, 255, 11, 40, 50, 255]), 4, pairs, 'mid')], [11, 30, 40, 255]);
    assert.deepEqual([...fillerAttribute(Uint8Array.from([2, 7]), 1, pairs, 'first')], [2]);
    assert.equal(fillKind('position'), 'mid');
    // Colour is copied from a real point, not blended: blending two points smears edges and texture.
    assert.equal(fillKind('rgba'), 'first');
    assert.equal(fillKind('intensity'), 'first');
    assert.equal(fillKind('classification'), 'first');
  });
});
