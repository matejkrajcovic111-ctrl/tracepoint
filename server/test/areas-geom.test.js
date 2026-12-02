// Geometry of work areas: valid polygons, overlap between areas, objects touching an area.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { entityInside, entityTouches, ownerAfter, extentTouches, insidePolygon, polygonsOverlap, validatePolygon } from '../lib/areas.js';

const X = -487300; const Y = -1212548;
const sq = (x0, y0, s) => [[X + x0, Y + y0], [X + x0 + s, Y + y0], [X + x0 + s, Y + y0 + s], [X + x0, Y + y0 + s]];

describe('area polygons', () => {
  it('accepts a simple polygon and drops a repeated closing corner', () => {
    const p = validatePolygon([...sq(0, 0, 10), [X, Y]]);
    assert.equal(p.length, 4);
  });
  it('refuses fewer than 3 corners, bad numbers and crossing edges', () => {
    assert.throws(() => validatePolygon([[X, Y], [X + 1, Y]]), /3 corners/);
    assert.throws(() => validatePolygon([[X, Y], [X + 1, 'a'], [X, Y + 1]]), /coordinates/);
    assert.throws(() => validatePolygon([[X, Y], [X + 10, Y + 10], [X + 10, Y], [X, Y + 10]]), /cross/);
  });
  it('refuses a polygon with no area', () => {
    assert.throws(() => validatePolygon([[X, Y], [X + 5, Y], [X + 10, Y]]), /area/);
  });
});

describe('overlap between areas', () => {
  it('neighbours sharing a border do not overlap', () => {
    assert.equal(polygonsOverlap(sq(0, 0, 10), sq(10, 0, 10)), false);
    assert.equal(polygonsOverlap(sq(0, 0, 10), sq(10, 5, 10)), false);
  });
  it('crossing edges, one inside the other, and the same polygon overlap', () => {
    assert.equal(polygonsOverlap(sq(0, 0, 10), sq(5, 5, 10)), true);
    assert.equal(polygonsOverlap(sq(0, 0, 10), sq(2, 2, 3)), true);
    assert.equal(polygonsOverlap(sq(2, 2, 3), sq(0, 0, 10)), true);
    assert.equal(polygonsOverlap(sq(0, 0, 10), sq(0, 0, 10)), true);
  });
  it('a 1 mm touch inside the tolerance is not an overlap', () => {
    assert.equal(polygonsOverlap(sq(0, 0, 10), sq(9.9995, 0, 10)), false);
  });
});

describe('what belongs to an area', () => {
  const area = sq(0, 0, 10);
  it('points inside (edge included) and outside', () => {
    assert.equal(insidePolygon(area, X + 5, Y + 5), true);
    assert.equal(insidePolygon(area, X + 10, Y + 5), true);
    assert.equal(insidePolygon(area, X + 10.01, Y + 5), false);
  });
  it('objects touch when a vertex is inside or a segment crosses', () => {
    const z = 260;
    assert.equal(entityTouches(area, { type: 'point', geometry: { p: [X + 1, Y + 1, z] } }), true);
    assert.equal(entityTouches(area, { type: 'point', geometry: { p: [X - 1, Y + 1, z] } }), false);
    assert.equal(entityTouches(area, { type: 'line', geometry: { a: [X - 5, Y + 5, z], b: [X + 15, Y + 5, z] } }), true);
    assert.equal(entityTouches(area, { type: 'polyline', geometry: { v: [[X - 5, Y - 5, z], [X - 5, Y + 20, z]], closed: false } }), false);
    assert.equal(entityTouches(area, { type: 'polyline', geometry: { v: [[X - 5, Y - 5, z], [X + 20, Y - 5, z], [X + 20, Y + 20, z], [X - 5, Y + 20, z]], closed: true } }), false);
    assert.equal(entityTouches(area, { type: 'circle', geometry: { c: [X + 5, Y + 5, z], r: 1 } }), true);
    assert.equal(entityTouches(area, { type: 'circle', geometry: { c: [X - 2, Y + 5, z], r: 3 } }), true);
    assert.equal(entityTouches(area, { type: 'circle', geometry: { c: [X - 5, Y + 5, z], r: 1 } }), false);
  });
  it('a scan extent touches when the boxes meet', () => {
    assert.equal(extentTouches(area, [X + 9, Y + 9, 0], [X + 30, Y + 30, 1]), true);
    assert.equal(extentTouches(area, [X + 11, Y, 0], [X + 30, Y + 30, 1]), false);
  });
});

describe('is an object entirely inside an area (workers draw only there)', () => {
  // A U shape: the notch x 4…6, y 4…10 is outside.
  const U = [[0, 0], [10, 0], [10, 10], [6, 10], [6, 4], [4, 4], [4, 10], [0, 10]];
  const g = (type, geometry) => ({ type, geometry });
  it('points inside or on the border are inside', () => {
    assert.equal(entityInside(U, g('point', { p: [1, 1, 0] })), true);
    assert.equal(entityInside(U, g('point', { p: [10, 5, 0] })), true);
    assert.equal(entityInside(U, g('point', { p: [5, 8, 0] })), false);
  });
  it('a line with both ends inside that passes through the notch is outside', () => {
    assert.equal(entityInside(U, g('line', { a: [2, 8, 0], b: [8, 8, 0] })), false);
    assert.equal(entityInside(U, g('line', { a: [2, 2, 0], b: [8, 2, 0] })), true);
    assert.equal(entityInside(U, g('line', { a: [4, 10, 0], b: [4, 4, 0] })), true); // along the border
  });
  it('a closed polyline counts its closing edge; a circle must fit', () => {
    assert.equal(entityInside(U, g('polyline', { v: [[2, 8, 0], [2, 2, 0], [8, 2, 0], [8, 8, 0]], closed: false })), true);
    assert.equal(entityInside(U, g('polyline', { v: [[2, 8, 0], [2, 2, 0], [8, 2, 0], [8, 8, 0]], closed: true })), false);
    assert.equal(entityInside(U, g('circle', { c: [2, 2, 0], r: 1.5 })), true);
    assert.equal(entityInside(U, g('circle', { c: [2, 2, 0], r: 3 })), false);
    assert.equal(entityInside(U, g('circle', { c: [5, 2, 0], r: 2.5 })), false); // reaches into the notch
  });
});

describe('who owns drawing after areas changed shape', () => {
  const A = { id: 1, poly: [[0, 0], [10, 0], [10, 10], [0, 10]] };
  const B = { id: 2, poly: [[10, 0], [20, 0], [20, 10], [10, 10]] };
  const pt = (x) => ({ type: 'point', geometry: { p: [x, 5, 0] } });
  const line = (x1, x2) => ({ type: 'line', geometry: { a: [x1, 5, 0], b: [x2, 5, 0] } });
  it('stays while it touches its own area', () => {
    assert.equal(ownerAfter([A, B], line(8, 15), 1), 1);
    assert.equal(ownerAfter([A, B], pt(10), 1), 1); // on the border
  });
  it('goes to the area containing it, else the first it touches, else none', () => {
    assert.equal(ownerAfter([A, B], pt(15), 1), 2);
    assert.equal(ownerAfter([A, B], line(15, 25), 1), 2);
    assert.equal(ownerAfter([A, B], pt(30), 1), null);
  });
});
