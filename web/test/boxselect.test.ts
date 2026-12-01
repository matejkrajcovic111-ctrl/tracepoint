import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { boxPick, selectionAfter } from '../src/cad/boxselect.ts';

type V3 = [number, number, number];
const O: V3 = [-487300, -1212548, 266];
const P = (x: number, y: number, z = 0): V3 => [O[0] + x, O[1] + y, O[2] + z];
// Screen: 10 px per metre from O, y down.
const project = (p: V3) => (p[2] > O[2] + 100 ? null : { x: (p[0] - O[0]) * 10 + 100, y: 400 - (p[1] - O[1]) * 10 });
const at = (x: number, y: number) => ({ x: x * 10 + 100, y: 400 - y * 10 });

const line = { id: 1, type: 'line', geometry: { a: P(0, 0), b: P(10, 0) } };
const poly = { id: 2, type: 'polyline', geometry: { v: [P(20, 0), P(30, 0), P(30, 10)], closed: true } };
const point = { id: 3, type: 'point', geometry: { p: P(5, 5) } };
const circle = { id: 4, type: 'circle', geometry: { c: P(50, 0), r: 5 } };
const all = [line, poly, point, circle];

describe('window and crossing selection', () => {
  it('left to right is a window: only objects entirely inside', () => {
    const r = boxPick(all, project, at(-1, 6), at(11, -1));
    assert.equal(r.crossing, false);
    assert.deepEqual(r.ids.sort(), [1, 3]);
  });
  it('a window that cuts an object leaves it out', () => {
    assert.deepEqual(boxPick(all, project, at(-1, 1), at(5, -1)).ids, []);
  });
  it('right to left is a crossing: objects inside or touching', () => {
    const r = boxPick(all, project, at(5, 1), at(-1, -1));
    assert.equal(r.crossing, true);
    assert.deepEqual(r.ids, [1]);
  });
  it('a crossing through a segment with no vertex inside still picks it', () => {
    assert.deepEqual(boxPick(all, project, at(26, 2), at(24, -2)).ids, [2]);
  });
  it('a crossing touching a circle edge picks it; a box inside the circle does not touch its edge', () => {
    assert.deepEqual(boxPick(all, project, at(56, 1), at(54, -1)).ids, [4]);
    assert.deepEqual(boxPick(all, project, at(51, 1), at(49, -1)).ids, []);
  });
  it('the closing segment of a closed polyline counts (crossing)', () => {
    assert.deepEqual(boxPick(all, project, at(26, 6), at(24, 4)).ids, [2]);
  });
  it('a window over a circle needs the whole circle', () => {
    assert.deepEqual(boxPick(all, project, at(44, 6), at(56, -6)).ids, [4]);
    assert.deepEqual(boxPick(all, project, at(46, 6), at(56, -6)).ids, []);
  });
  it('an object behind the camera is never picked by a window', () => {
    const behind = { id: 9, type: 'point', geometry: { p: P(1, 1, 500) } };
    assert.deepEqual(boxPick([behind], project, at(-5, 5), at(5, -5)).ids, []);
  });
});

describe('how a click or box changes the selection', () => {
  it('plain: replaces it', () => assert.deepEqual(selectionAfter([1, 2], [3], 'replace'), [3]));
  it('Shift: adds (already selected ones stay)', () => assert.deepEqual(selectionAfter([1, 2], [2, 3], 'add'), [1, 2, 3]));
  it('Ctrl: removes, others stay', () => assert.deepEqual(selectionAfter([1, 2, 3], [2, 9], 'remove'), [1, 3]));
});
