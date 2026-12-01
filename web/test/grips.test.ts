import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { followers, gripsOf, moveGrip, pickEntity, pickGrip, pointsAt, type V3 } from '../src/cad/grips.ts';

const A: V3 = [-487300.556, -1212548.976, 266.002];
const B: V3 = [A[0] + 10, A[1], A[2] + 1];
const C: V3 = [A[0] + 10, A[1] + 10, A[2] + 2];
const pl = (closed = false) => ({ id: 1, type: 'polyline', geometry: { v: [A, B, C], closed } });
// Screen: 10 px per metre from A, y down.
const project = (p: V3) => ({ x: (p[0] - A[0]) * 10 + 100, y: 400 - (p[1] - A[1]) * 10 });

describe('grips', () => {
  it('a polyline has a grip on every vertex and nowhere else', () => {
    assert.deepEqual(gripsOf(pl()).map((x) => [x.kind, x.p]), [['vertex', A], ['vertex', B], ['vertex', C]]);
    assert.equal(gripsOf(pl(true)).length, 3);
  });

  it('a line has its two ends, a point itself, a circle its centre', () => {
    assert.deepEqual(gripsOf({ id: 2, type: 'line', geometry: { a: A, b: B } }).map((g) => g.p), [A, B]);
    assert.deepEqual(gripsOf({ id: 3, type: 'point', geometry: { p: A } }).map((g) => g.p), [A]);
    assert.deepEqual(gripsOf({ id: 4, type: 'circle', geometry: { c: A, r: 2 } }).map((g) => g.kind), ['center']);
  });

  it('moving a vertex grip moves only that vertex, in 3D', () => {
    const to: V3 = [B[0] + 1, B[1] + 2, B[2] + 3];
    const g = gripsOf(pl()).find((x) => x.index === 1)!;
    assert.deepEqual(moveGrip(pl(), g, to), { v: [A, to, C], closed: false });
  });

  it('moves a point, a line end and a circle', () => {
    const to: V3 = [A[0] + 1, A[1] + 1, A[2]];
    const point = { id: 3, type: 'point', geometry: { p: A } };
    assert.deepEqual(moveGrip(point, gripsOf(point)[0], to), { p: to });
    const line = { id: 2, type: 'line', geometry: { a: A, b: B } };
    assert.deepEqual(moveGrip(line, gripsOf(line)[1], to), { a: A, b: to });
    const circle = { id: 4, type: 'circle', geometry: { c: A, r: 2 } };
    assert.deepEqual(moveGrip(circle, gripsOf(circle)[0], to), { c: to, r: 2 });
  });

  it('picks the grip nearest the cursor within the tolerance', () => {
    const grips = gripsOf(pl());
    assert.equal(pickGrip(grips, project, { x: 202, y: 401 })?.index, 1); // B is at (200, 400)
    assert.equal(pickGrip(grips, project, { x: 150, y: 401 }), null); // middle of a segment: no grip
  });
});

describe('points that sit on a moved vertex', () => {
  const pt = (id: number, p: V3) => ({ id, type: 'point', geometry: { p } });

  it('are the points at the vertex (within a millimetre), not the others', () => {
    const near: V3 = [B[0] + 0.0004, B[1], B[2]];
    const list = [pt(10, B), pt(11, near), pt(12, A), { id: 13, type: 'polyline', geometry: { v: [B, C] } }];
    assert.deepEqual(pointsAt(list, B).map((e) => e.id), [10, 11]);
  });

  it('a moved polyline vertex takes them onto its new place', () => {
    const to: V3 = [B[0] + 5, B[1] - 1, B[2] + 0.2];
    const g = gripsOf(pl()).find((x) => x.index === 1)!;
    const moves = followers([pt(10, B), pt(12, A)], pl(), g, to);
    assert.deepEqual(moves, [{ id: 10, geometry: { p: to } }]);
  });

  it('a moved point or circle takes nothing along', () => {
    const point = pt(3, B);
    assert.deepEqual(followers([pt(10, B)], point, gripsOf(point)[0], A), []);
  });
});

describe('picking objects', () => {
  const point = { id: 9, type: 'point', geometry: { p: B } };
  const circle = { id: 8, type: 'circle', geometry: { c: [A[0] + 30, A[1], A[2]] as V3, r: 2 } };

  it('picks a polyline by any segment, a circle by its outline', () => {
    assert.equal(pickEntity([pl(), circle], project, { x: 130, y: 403 })?.id, 1);
    assert.equal(pickEntity([pl(), circle], project, { x: 400 + 20, y: 400 })?.id, 8); // right side of the circle
    assert.equal(pickEntity([pl(), circle], project, { x: 400, y: 400 }), null); // centre of the circle is empty
  });

  it('prefers a point over the polyline it sits on', () => {
    assert.equal(pickEntity([pl(), point], project, { x: 201, y: 400 })?.id, 9);
  });

  it('picks nothing far from everything', () => {
    assert.equal(pickEntity([pl(), point], project, { x: 600, y: 100 }), null);
  });
});
