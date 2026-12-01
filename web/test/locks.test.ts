import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lengthPoint, orthoPoint, parseLength, planeZ, rayPlane, type Plane } from '../src/cad/locks.ts';

type V3 = [number, number, number];
const O: V3 = [-487300.556, -1212548.976, 266.002];
const P = (x: number, y: number, z = 0): V3 => [O[0] + x, O[1] + y, O[2] + z];
const close = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
const closeV = (a: V3 | null, b: V3, tol = 1e-6) => { assert.ok(a); a.forEach((v, i) => close(v, b[i], tol)); };

describe('the locked height as a plane', () => {
  const level: Plane = { x0: O[0], y0: O[1], z0: O[2] + 2, a: 0, b: 0 };
  it('the cursor ray meets it (drawing where there is no cloud)', () => {
    closeV(rayPlane({ origin: P(3, 4, 12), dir: [0, 0.6, -0.8] }, level), P(3, 4 + 7.5, 2));
    assert.equal(rayPlane({ origin: P(0, 0, 12), dir: [1, 0, 0] }, level), null, 'parallel');
    assert.equal(rayPlane({ origin: P(0, 0, 12), dir: [0, 0, 1] }, level), null, 'behind');
  });
  it('a sloped plane gives the height at a place', () => {
    close(planeZ({ x0: O[0], y0: O[1], z0: O[2], a: 0.1, b: -0.05 }, O[0] + 10, O[1] + 4), O[2] + 1 - 0.2);
  });
});

describe('F8: 90° to the previous segment', () => {
  const prev = P(0, 0, 0), last = P(10, 0, 1);
  it('along the previous segment when the cursor is more that way', () => {
    closeV(orthoPoint(prev, last, P(15, 1, 3)), P(15, 0, 3));
  });
  it('across it when the cursor is more that way (either side)', () => {
    closeV(orthoPoint(prev, last, P(11, 6, 2)), P(10, 6, 2));
    closeV(orthoPoint(prev, last, P(9, -4, 2)), P(10, -4, 2));
  });
  it('works on a slanted previous segment', () => {
    closeV(orthoPoint(P(0, 0), P(3, 4), P(3 - 4 + 0.1, 4 + 3, 5)), P(3 - 4, 4 + 3, 5), 0.1);
  });
});

describe('typed length', () => {
  it('reads a positive number with a decimal point or comma', () => {
    assert.equal(parseLength('2,5'), 2.5);
    assert.equal(parseLength(' 12.25 '), 12.25);
    assert.equal(parseLength('0'), null);
    assert.equal(parseLength('-3'), null);
    assert.equal(parseLength('PL'), null);
  });
  it('the next point at that plan distance toward the cursor, keeping the slope', () => {
    closeV(lengthPoint(P(0, 0, 0), P(6, 8, 1), 5), P(3, 4, 0.5));
    assert.equal(lengthPoint(P(0, 0, 0), P(0, 0, 3), 5), null, 'cursor straight above: no direction');
  });
});
