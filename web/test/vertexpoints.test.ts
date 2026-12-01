import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { nextNumbers, pickLinework, pointLabel, vertexPoints, type V3 } from '../src/cad/vertexpoints.ts';

const A: V3 = [-487300.556, -1212548.976, 266.002];
const B: V3 = [A[0] + 1, A[1], A[2]];
const C: V3 = [A[0] + 1, A[1] + 1, A[2] + 0.5];

describe('points at vertices', () => {
  it('gives every vertex once', () => {
    assert.deepEqual(vertexPoints([A, B, C], []), [A, B, C]);
    assert.deepEqual(vertexPoints([A, B, A, C], []), [A, B, C], 'a vertex visited twice gets one point');
  });

  it('skips vertices that already have a point within a millimetre (3D)', () => {
    const near: V3 = [B[0] + 0.0004, B[1], B[2]];
    assert.deepEqual(vertexPoints([A, B, C], [near]), [A, C]);
    const below: V3 = [B[0], B[1], B[2] - 0.5]; // same place on the map, other height: a different point
    assert.deepEqual(vertexPoints([A, B, C], [below]), [A, B, C]);
  });
});

describe('picking a line or polyline on screen', () => {
  // Screen = x/y metres from A, 100 px per metre.
  const project = (p: V3) => ({ x: (p[0] - A[0]) * 100, y: (p[1] - A[1]) * 100 });
  const line = { id: 1, type: 'line' as const, geometry: { a: A, b: B } };
  const poly = { id: 2, type: 'polyline' as const, geometry: { v: [B, C], closed: false } };
  const pt = { id: 3, type: 'point' as const, geometry: { p: [A[0] + 0.5, A[1] + 0.02, A[2]] as V3 } };

  it('takes the nearest segment within the tolerance, not points or circles', () => {
    assert.equal(pickLinework([line, poly, pt], project, { x: 50, y: 3 }, 8)?.id, 1);
    assert.equal(pickLinework([line, poly, pt], project, { x: 97, y: 50 }, 8)?.id, 2);
    assert.equal(pickLinework([line, poly, pt], project, { x: 50, y: 30 }, 8), null);
  });

  it('counts the closing segment of a closed polyline', () => {
    const closed = { id: 4, type: 'polyline' as const, geometry: { v: [A, B, C], closed: true } };
    assert.equal(pickLinework([closed], project, { x: 50, y: 52 }, 8)?.id, 4); // on C→A
    assert.equal(pickLinework([{ ...closed, geometry: { ...closed.geometry, closed: false } }], project, { x: 50, y: 52 }, 8), null);
  });

  it('ignores segments behind the camera', () => {
    const hidden = (p: V3) => (p === C ? null : project(p));
    assert.equal(pickLinework([poly], hidden, { x: 97, y: 50 }, 8), null);
  });
});

describe('point labels', () => {
  it('shows number / code and the height under it', () => {
    assert.deepEqual(pointLabel({ number: 10001, code: '618' }, A), ['10001 / 618', '266.002']);
    assert.deepEqual(pointLabel({ number: 20003 }, [0, 0, -1.2345]), ['20003', '-1.235']);
  });

  it('shows only the parts that are switched on', () => {
    const p = { number: 10001, code: '618' };
    assert.deepEqual(pointLabel(p, A, { number: true, code: false, height: true }), ['10001', '266.002']);
    assert.deepEqual(pointLabel(p, A, { number: false, code: true, height: false }), ['618']);
    assert.deepEqual(pointLabel(p, A, { number: false, code: false, height: true }), ['266.002']);
    assert.deepEqual(pointLabel(p, A, { number: false, code: false, height: false }), []);
    assert.deepEqual(pointLabel({ number: 7 }, A, { number: false, code: true, height: false }), []);
  });
});

describe('the numbers the next points will get (shown while drawing)', () => {
  const pt = (authorId: number, number: number) => ({ type: 'point', authorId, props: { number } });
  it('my highest number + 1, + 2 … (other people’s numbers do not count)', () => {
    assert.deepEqual(nextNumbers([pt(7, 10003), pt(7, 10001), pt(8, 20050), { type: 'line', authorId: 7, props: {} }], 7, 3), [10004, 10005, 10006]);
  });
  it('none of my points yet: unknown until the server gives my block', () => {
    assert.deepEqual(nextNumbers([pt(8, 20050)], 7, 2), [null, null]);
  });
});
