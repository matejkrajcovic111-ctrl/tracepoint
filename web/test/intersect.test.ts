import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { intersect, type V3 } from '../src/cad/intersect.ts';
import { pickSegment } from '../src/cad/vertexpoints.ts';

describe('intersection of two lines (plan)', () => {
  it('a real crossing: the point, height along the first line', () => {
    assert.deepEqual(intersect([[0, 0, 0], [10, 0, 10]], [[5, -5, 0], [5, 5, 0]]), { p: [5, 0, 5], onExtension: false });
  });

  it('a crossing on the extension of the first line, height extended linearly', () => {
    assert.deepEqual(intersect([[0, 0, 0], [4, 0, 4]], [[5, -5, 0], [5, 5, 0]]), { p: [5, 0, 5], onExtension: true });
  });

  it('a crossing on the extension of the second line only', () => {
    const r = intersect([[0, 0, 1], [10, 0, 1]], [[5, 2, 0], [5, 7, 0]]);
    assert.deepEqual(r, { p: [5, 0, 1], onExtension: true });
  });

  it('parallel lines: no point', () => {
    assert.deepEqual(intersect([[0, 0, 0], [1, 0, 0]], [[0, 1, 0], [1, 1, 0]]), { error: 'parallel' });
  });

  it('the same segment twice: no point', () => {
    const s: [V3, V3] = [[0, 0, 0], [3, 4, 1]];
    assert.deepEqual(intersect(s, s), { error: 'parallel' });
  });

  it('nearly parallel lines crossing 5 km away: no point', () => {
    assert.deepEqual(intersect([[0, 0, 0], [10, 0, 0]], [[0, 1, 0], [10, 0.998, 0]]), { error: 'far' });
  });

  it('national-grid values stay exact', () => {
    const X = -474215.94, Y = -1180957.33;
    const r = intersect([[X - 3, Y, 264.5], [X + 3, Y, 264.5]], [[X, Y - 2, 260], [X, Y + 2, 262]]);
    assert.ok('p' in r);
    assert.ok(Math.abs(r.p[0] - X) < 1e-6 && Math.abs(r.p[1] - Y) < 1e-6 && Math.abs(r.p[2] - 264.5) < 1e-9);
  });
});

describe('the segment under the cursor', () => {
  const project = (p: V3) => ({ x: p[0], y: p[1] });
  it('gives the polyline segment nearest the cursor', () => {
    const pl = { type: 'polyline', geometry: { v: [[0, 0, 0], [10, 0, 0], [10, 10, 0]] as V3[], closed: false } };
    assert.deepEqual(pickSegment(pl, project, { x: 9, y: 6 }), [[10, 0, 0], [10, 10, 0]]);
    assert.deepEqual(pickSegment(pl, project, { x: 3, y: 1 }), [[0, 0, 0], [10, 0, 0]]);
  });

  it('a line is its own segment', () => {
    const l = { type: 'line', geometry: { a: [0, 0, 0] as V3, b: [1, 1, 0] as V3 } };
    assert.deepEqual(pickSegment(l, project, { x: 0.5, y: 0.4 }), [[0, 0, 0], [1, 1, 0]]);
  });
});
