import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from '../src/cad/summary.ts';

type V3 = [number, number, number];
const O: V3 = [-487300.556, -1212548.976, 266.002];
const P = (x: number, y: number, z = 0): V3 => [O[0] + x, O[1] + y, O[2] + z];
const close = (a: number | undefined, b: number, tol = 1e-6) => assert.ok(a !== undefined && Math.abs(a - b) <= tol, `${a} ≠ ${b}`);

const open = { type: 'polyline', geometry: { v: [P(0, 0, 0), P(3, 0, 0), P(3, 4, 3)], closed: false } };
const square = { type: 'polyline', geometry: { v: [P(0, 0), P(10, 0), P(10, 10), P(0, 10)], closed: true } };
const line = { type: 'line', geometry: { a: P(0, 0, 0), b: P(6, 8, 0) } };
const circle = { type: 'circle', geometry: { c: P(0, 0), r: 2 } };
const point = { type: 'point', geometry: { p: P(1, 2, 3) } };

describe('Properties numbers', () => {
  it('an open polyline: 2D and 3D length, Δh, vertices, no area', () => {
    const s = summarize([open]);
    close(s.length2d, 7);
    close(s.length3d, 3 + 5);
    close(s.dh, 3);
    assert.equal(s.vertices, 3);
    assert.equal(s.area, undefined);
  });
  it('a closed polyline: area in plan, and its closing side counts in the length', () => {
    const s = summarize([square]);
    close(s.area, 100);
    close(s.length2d, 40);
    assert.equal(s.dh, undefined, 'no first-to-last height difference on a closed shape');
    assert.equal(s.vertices, 4);
  });
  it('area does not depend on the vertex order (clockwise or not)', () => {
    close(summarize([{ ...square, geometry: { ...square.geometry, v: [...square.geometry.v].reverse() } }]).area, 100);
  });
  it('a circle: circumference and area', () => {
    const s = summarize([circle]);
    close(s.length2d, 4 * Math.PI);
    close(s.area, 4 * Math.PI);
  });
  it('several: count per type, total length, total area of closed shapes', () => {
    const s = summarize([open, square, line, circle, point]);
    assert.deepEqual(s.byType, { polyline: 2, line: 1, circle: 1, point: 1 });
    close(s.length2d, 7 + 40 + 10 + 4 * Math.PI);
    close(s.area, 100 + 4 * Math.PI);
  });
  it('points only: no length', () => {
    const s = summarize([point]);
    assert.equal(s.length2d, undefined);
    assert.equal(s.area, undefined);
  });
});
