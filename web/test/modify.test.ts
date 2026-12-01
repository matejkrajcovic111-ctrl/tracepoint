import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addVertex, breakBetween, breakPart, deleteVertex, explode, extendEnd, joinShapes, mirrorPoint, offsetShape,
  rotatePoint, scalePoint, splitAt, transformShape, trimAt, type Shape,
} from '../src/cad/modify.ts';

type V3 = [number, number, number];
const O: V3 = [-487300, -1212548, 266];
const P = (x: number, y: number, z = 0): V3 => [O[0] + x, O[1] + y, O[2] + z];
const close = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
const closeV = (a: V3 | undefined, b: V3, tol = 1e-6) => { assert.ok(a, 'missing point'); a.forEach((v, i) => close(v, b[i], tol)); };
const line = (a: V3, b: V3): Shape => ({ type: 'line', geometry: { a, b } });
const poly = (v: V3[], closed = false): Shape => ({ type: 'polyline', geometry: { v, closed } });
const runOf = (s: Shape): V3[] => (s.type === 'line' ? [s.geometry.a!, s.geometry.b!] : s.geometry.v!);

describe('move, rotate, scale, mirror (in plan, heights kept)', () => {
  it('rotates 90° counter-clockwise about a base point', () => closeV(rotatePoint(P(2, 0, 5), P(0, 0), Math.PI / 2), P(0, 2, 5)));
  it('scales plan distances from the base point', () => closeV(scalePoint(P(2, 1, 5), P(0, 0), 3), P(6, 3, 5)));
  it('mirrors across a line', () => closeV(mirrorPoint(P(1, 2, 5), P(0, 0), P(1, 1)), P(2, 1, 5)));
  it('transforms every coordinate of a shape; a circle radius scales with the factor', () => {
    const c = transformShape({ type: 'circle', geometry: { c: P(1, 0, 3), r: 2 } }, (p) => scalePoint(p, P(0, 0), 2), 2);
    closeV(c.geometry.c, P(2, 0, 3));
    assert.equal(c.geometry.r, 4);
    const pl = transformShape(poly([P(0, 0, 1), P(1, 0, 2)]), (p) => [p[0] + 1, p[1], p[2]]);
    closeV(pl.geometry.v![1], P(2, 0, 2));
  });
});

describe('offset', () => {
  it('a line toward the side clicked, heights kept', () => {
    const g = offsetShape(line(P(0, 0, 1), P(10, 0, 2)), 2, P(5, -3))!;
    closeV(g.a, P(0, -2, 1)); closeV(g.b, P(10, -2, 2));
  });
  it('an open polyline with mitred corners', () => {
    const g = offsetShape(poly([P(0, 0), P(10, 0), P(10, 10)]), 1, P(5, 5))!;
    closeV(g.v![0], P(0, 1)); closeV(g.v![1], P(9, 1)); closeV(g.v![2], P(9, 10));
  });
  it('a closed square inward and outward', () => {
    const sq = poly([P(0, 0), P(10, 0), P(10, 10), P(0, 10)], true);
    const inner = offsetShape(sq, 1, P(5, 5))!;
    assert.equal(inner.closed, true);
    closeV(inner.v![0], P(1, 1)); closeV(inner.v![2], P(9, 9));
    closeV(offsetShape(sq, 1, P(-3, 5))!.v![0], P(-1, -1));
  });
  it('a circle grows or shrinks; too small is null', () => {
    const c: Shape = { type: 'circle', geometry: { c: P(0, 0), r: 5 } };
    assert.equal(offsetShape(c, 1, P(10, 0))!.r, 6);
    assert.equal(offsetShape(c, 1, P(1, 0))!.r, 4);
    assert.equal(offsetShape(c, 6, P(1, 0)), null);
  });
});

describe('trim (quick mode: every other object cuts)', () => {
  const cutter = line(P(5, -5), P(5, 5));
  it('removes the piece of a line that was clicked, up to the cutting edge', () => {
    const out = trimAt(line(P(0, 0, 0), P(10, 0, 10)), [cutter], P(8, 0))!;
    assert.equal(out.length, 1);
    assert.equal(out[0].type, 'line');
    closeV(out[0].geometry.a, P(0, 0, 0)); closeV(out[0].geometry.b, P(5, 0, 5));
  });
  it('a middle piece between two edges leaves two objects', () => {
    const out = trimAt(line(P(0, 0), P(10, 0)), [line(P(3, -1), P(3, 1)), line(P(7, -1), P(7, 1))], P(5, 0))!;
    assert.equal(out.length, 2);
    closeV(out[0].geometry.b, P(3, 0)); closeV(out[1].geometry.a, P(7, 0));
  });
  it('an object no edge crosses is left alone (never deleted)', () => {
    assert.equal(trimAt(line(P(0, 10), P(10, 10)), [cutter], P(5, 10)), null);
    assert.equal(trimAt({ type: 'circle', geometry: { c: P(0, 30), r: 1 } }, [cutter], P(1, 30)), null);
  });
  it('a closed polyline cut twice keeps the rest as one open polyline', () => {
    const sq = poly([P(0, 0), P(10, 0), P(10, 10), P(0, 10)], true);
    const out = trimAt(sq, [line(P(5, -5), P(5, 15))], P(8, 0))!;
    assert.equal(out.length, 1);
    const v = runOf(out[0]);
    assert.equal(out[0].geometry.closed, false);
    closeV(v[0], P(5, 10)); closeV(v[v.length - 1], P(5, 0));
    assert.equal(v.length, 4);
  });
  it('a circle cut by a line becomes the arc on the other side', () => {
    const out = trimAt({ type: 'circle', geometry: { c: P(0, 0, 2), r: 5 } }, [line(P(0, -10), P(0, 10))], P(5, 0))!;
    assert.equal(out.length, 1);
    assert.equal(out[0].type, 'polyline');
    assert.ok(runOf(out[0]).every((p) => p[0] <= O[0] + 1e-6), 'only the left half stays');
  });
});

describe('extend', () => {
  it('the end nearest the click reaches the boundary, keeping the slope', () => {
    const g = extendEnd(line(P(0, 0, 0), P(4, 0, 2)), [line(P(10, -5), P(10, 5))], P(3.5, 0))!;
    closeV(g.a, P(0, 0, 0)); closeV(g.b, P(10, 0, 5));
  });
  it('a polyline end; nothing in the way gives null', () => {
    const g = extendEnd(poly([P(0, 0), P(0, 4), P(2, 4)]), [line(P(6, 0), P(6, 10))], P(1.8, 4))!;
    closeV(g.v![2], P(6, 4));
    assert.equal(extendEnd(line(P(0, 0), P(4, 0)), [line(P(-6, -5), P(-6, 5))], P(3.9, 0)), null);
  });
});

describe('break and break at a point', () => {
  it('break removes the part between two points of a line', () => {
    const out = breakBetween(line(P(0, 0), P(10, 0)), P(3, 0.1), P(6, -0.1))!;
    assert.equal(out.length, 2);
    closeV(out[0].geometry.b, P(3, 0)); closeV(out[1].geometry.a, P(6, 0));
  });
  it('break of a closed polyline leaves one open polyline from the 2nd point round to the 1st', () => {
    const out = breakBetween(poly([P(0, 0), P(10, 0), P(10, 10), P(0, 10)], true), P(2, 0), P(4, 0))!;
    assert.equal(out.length, 1);
    const v = runOf(out[0]);
    closeV(v[0], P(4, 0)); closeV(v[v.length - 1], P(2, 0));
  });
  it('break at a point splits an open polyline in two, heights interpolated', () => {
    const out = splitAt(poly([P(0, 0, 0), P(10, 0, 10), P(10, 10, 10)]), P(5, 0))!;
    assert.equal(out.length, 2);
    closeV(runOf(out[0]).at(-1), P(5, 0, 5)); closeV(runOf(out[1])[0], P(5, 0, 5));
  });
  it('break at a point opens a closed polyline there; a circle cannot be split at one point', () => {
    const out = splitAt(poly([P(0, 0), P(10, 0), P(10, 10)], true), P(5, 0))!;
    assert.equal(out.length, 1);
    closeV(runOf(out[0])[0], P(5, 0)); closeV(runOf(out[0]).at(-1), P(5, 0));
    assert.equal(splitAt({ type: 'circle', geometry: { c: P(0, 0), r: 1 } }, P(1, 0)), null);
  });
});

describe('join and explode', () => {
  it('joins lines and polylines whose ends meet into one polyline; a closed chain closes', () => {
    const out = joinShapes([line(P(0, 0), P(10, 0)), poly([P(10, 10), P(10, 0)]), line(P(0, 10), P(10, 10))]);
    assert.equal(out.length, 1);
    assert.equal(out[0].geometry.v!.length, 4);
    assert.equal(out[0].geometry.closed, false);
    const ring = joinShapes([line(P(0, 0), P(10, 0)), line(P(10, 0), P(10, 10)), line(P(10, 10), P(0, 0))]);
    assert.equal(ring[0].geometry.closed, true);
    assert.equal(ring[0].geometry.v!.length, 3);
  });
  it('objects that do not meet stay apart', () => {
    assert.equal(joinShapes([line(P(0, 0), P(1, 0)), line(P(5, 0), P(6, 0))]).length, 2);
  });
  it('explode turns a polyline into lines (closed: the closing one too)', () => {
    assert.equal(explode(poly([P(0, 0), P(1, 0), P(1, 1)], true)).length, 3);
  });
});

describe('break preview', () => {
  it('lights up the piece between the two break points', () => {
    const v = breakPart(line(P(0, 0), P(10, 0, 10)), P(7, 0.2), P(3, -0.1))!;
    closeV(v[0], P(3, 0, 3)); closeV(v.at(-1), P(7, 0, 7));
  });
  it('on a closed polyline it runs from the first point onward, past the start', () => {
    const v = breakPart(poly([P(0, 0), P(10, 0), P(10, 10), P(0, 10)], true), P(0, 5), P(5, 0))!;
    closeV(v[0], P(0, 5)); closeV(v[1], P(0, 0)); closeV(v.at(-1), P(5, 0));
  });
});

describe('vertices', () => {
  it('adds the vertex where the user clicks, on the segment that was picked', () => {
    const g = addVertex(poly([P(0, 0), P(10, 0), P(10, 10)]), P(9.9, 6), P(14, 4, 3))!;
    assert.equal(g.v!.length, 4);
    closeV(g.v![2], P(14, 4, 3)); closeV(g.v![1], P(10, 0)); closeV(g.v![3], P(10, 10));
  });
  it('the closing segment of a closed polyline takes the new vertex last', () => {
    const g = addVertex(poly([P(0, 0), P(10, 0), P(10, 10), P(0, 10)], true), P(0, 5), P(-3, 5))!;
    closeV(g.v!.at(-1), P(-3, 5)); assert.equal(g.closed, true);
  });
  it('adds a vertex on the clicked segment with an interpolated height', () => {
    const g = addVertex(poly([P(0, 0, 0), P(10, 0, 10)]), P(4, 0.2))!;
    assert.equal(g.v!.length, 3);
    closeV(g.v![1], P(4, 0, 4));
  });
  it('a line with an added vertex becomes a polyline', () => {
    assert.equal(addVertex(line(P(0, 0), P(10, 0)), P(5, 0))!.v!.length, 3);
  });
  it('removes the nearest vertex, but a polyline keeps at least 2', () => {
    assert.equal(deleteVertex(poly([P(0, 0), P(5, 0), P(10, 0)]), P(5.1, 0))!.v!.length, 2);
    assert.equal(deleteVertex(poly([P(0, 0), P(5, 0)]), P(0, 0)), null);
  });
});
