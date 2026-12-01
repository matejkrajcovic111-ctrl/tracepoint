import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { distanceReport, measure, measureLabels, measureLines } from '../src/cad/measure.ts';

const A: [number, number, number] = [-487300.556, -1212548.976, 266.002];
const ALL = { d: true, s: true, dh: true, slope: true };
const words = { slope: 'sklon' };

describe('measurement at the cursor', () => {
  it('measures map length, 3D length, height difference and slope', () => {
    const m = measure(A, [A[0] + 3, A[1] + 4, A[2] + 0.5]);
    assert.equal(m.d, 5);
    assert.ok(Math.abs(m.s - Math.hypot(5, 0.5)) < 1e-9);
    assert.ok(Math.abs(m.dh - 0.5) < 1e-9);
    assert.ok(Math.abs(m.slope! - 10) < 1e-9);
  });

  it('has no slope straight up', () => {
    assert.equal(measure(A, [A[0], A[1], A[2] + 2]).slope, null);
  });

  it('shows the switched-on values, with the sign of the height difference', () => {
    const b: [number, number, number] = [A[0] + 3, A[1] + 4, A[2] - 0.5];
    assert.deepEqual(measureLines(A, b, ALL, words), ['d  5.000 m', 's  5.025 m', 'Δh  −0.500 m', 'sklon  −10.0 %']);
    assert.deepEqual(measureLines(A, b, { d: true, s: false, dh: false, slope: true }, words), ['d  5.000 m', 'sklon  −10.0 %']);
    assert.deepEqual(measureLines(A, b, { d: false, s: false, dh: false, slope: false }, words), []);
    assert.deepEqual(measureLines(A, [A[0], A[1], A[2] + 1], { d: false, s: false, dh: true, slope: true }, words), ['Δh  +1.000 m', 'sklon  –']);
  });
});

describe('measure distance (DI): the report after each click', () => {
  const W = { slope: 'sklon', total: 'spolu' };
  it('one segment: 2D, 3D, height difference and slope on one line, no total', () => {
    const r = distanceReport([A, [A[0] + 3, A[1] + 4, A[2] + 0.5]], W);
    assert.equal(r, 'd 5.000 m · s 5.025 m · Δh +0.500 m · sklon 10.0 %');
  });
  it('more segments: the last one, then the totals along the path', () => {
    const r = distanceReport([A, [A[0] + 3, A[1] + 4, A[2]], [A[0] + 3, A[1] + 10, A[2] - 1]], W);
    assert.equal(r, 'd 6.000 m · s 6.083 m · Δh −1.000 m · sklon −16.7 % · spolu d 11.000 m · s 11.083 m');
  });
  it('fewer than two points: nothing to report', () => {
    assert.equal(distanceReport([A], W), '');
  });
});

describe('measure distance (DI): the numbers drawn on the measured line', () => {
  const W = { slope: 'sklon', total: 'Σ' };
  it('each stretch gets every ticked value at its middle', () => {
    const b: [number, number, number] = [A[0] + 3, A[1] + 4, A[2] + 0.5];
    const l = measureLabels([A, b], ALL, W);
    assert.equal(l.length, 1);
    assert.equal(l[0].text, 'd  5.000 m\ns  5.025 m\nΔh  +0.500 m\nsklon  10.0 %');
    assert.deepEqual(l[0].p, [A[0] + 1.5, A[1] + 2, A[2] + 0.25]);
  });
  it('only the ticked values', () => {
    const b: [number, number, number] = [A[0] + 3, A[1] + 4, A[2] + 0.5];
    assert.equal(measureLabels([A, b], { d: true, s: false, dh: true, slope: false }, W)[0].text, 'd  5.000 m\nΔh  +0.500 m');
  });
  it('two or more stretches: also the totals (2D and 3D, as ticked) at the last point', () => {
    const b: [number, number, number] = [A[0] + 3, A[1] + 4, A[2]];
    const c: [number, number, number] = [A[0] + 3, A[1] + 10, A[2]];
    const l = measureLabels([A, b, c], ALL, W);
    assert.equal(l.length, 3);
    assert.equal(l[2].text, 'Σ d  11.000 m\nΣ s  11.000 m');
    assert.deepEqual(l[2].p, c);
    assert.equal(measureLabels([A, b, c], { d: false, s: false, dh: true, slope: true }, W).length, 2, 'no total without d or s');
  });
  it('one point or none: no numbers', () => assert.deepEqual(measureLabels([A], ALL, W), []));
});
