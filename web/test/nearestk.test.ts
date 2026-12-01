// The k nearest of many (the point labels: the 300 nearest of a drawing's points, re-chosen four times a second).
// Sorting all 25 000 points every time took a third of an orbit on an office PC; a bounded heap keeps only k.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { nearestK } from '../src/cad/nearestk.ts';

describe('nearestK', () => {
  it('the k smallest, nearest first, the same as sorting everything', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const [n, k] of [[0, 5], [3, 5], [10, 10], [1000, 1], [5000, 300]]) {
      const d = Array.from({ length: n }, () => Math.round(rnd() * 1e6) / 7);
      const want = d.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, k).map((x) => x[1]);
      assert.deepEqual(nearestK(n, (i) => d[i], k), want, `n=${n} k=${k}`);
    }
  });

  it('ties: the earlier index first; negative distances (forced to the front) first', () => {
    assert.deepEqual(nearestK(5, (i) => [2, 1, 1, -1, 2][i], 3), [3, 1, 2]);
  });

  it('k of 0 is nothing', () => assert.deepEqual(nearestK(4, () => 1, 0), []));

  it('25 000 points, 300 nearest: much cheaper than a full sort', { skip: process.env.TP_SKIP_SPEED_TESTS === '1' && 'speed checks are off on this runner (TP_SKIP_SPEED_TESTS)' }, () => {
    const d = Float64Array.from({ length: 25_000 }, (_, i) => Math.sin(i) * 1000);
    nearestK(d.length, (i) => d[i], 300);
    const t = performance.now();
    for (let r = 0; r < 20; r++) nearestK(d.length, (i) => d[i], 300);
    assert.ok((performance.now() - t) / 20 < 3, `${((performance.now() - t) / 20).toFixed(2)} ms each`);
  });
});
