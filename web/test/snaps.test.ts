import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_SNAPS, findSnap, type SnapSet } from '../src/cad/snaps.ts';

type V3 = [number, number, number];
const O: V3 = [-487300, -1212548, 266];
const P = (x: number, y: number, z = 0): V3 => [O[0] + x, O[1] + y, O[2] + z];
// Screen: 10 px per metre from O, y down; cursor positions are given in metres for readability.
const project = (p: V3) => ({ x: (p[0] - O[0]) * 10 + 100, y: 400 - (p[1] - O[1]) * 10 });
const at = (x: number, y: number) => ({ x: x * 10 + 100, y: 400 - y * 10 });
const only = (...k: (keyof SnapSet)[]): SnapSet => Object.fromEntries(Object.keys(ALL_SNAPS).map((x) => [x, k.includes(x as keyof SnapSet)])) as SnapSet;

const line = { id: 1, type: 'line', geometry: { a: P(0, 0, 0), b: P(10, 0, 2) } };
const cross = { id: 2, type: 'polyline', geometry: { v: [P(5, -5, 4), P(5, 5, 4)], closed: false } };
const point = { id: 3, type: 'point', geometry: { p: P(20, 20, 1) } };
const circle = { id: 4, type: 'circle', geometry: { c: P(30, 0, 3), r: 5 } };
const all = [line, cross, point, circle];
const near = (a: V3, b: V3) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);

describe('snaps', () => {
  it('END: a line end or polyline vertex near the cursor', () => {
    const s = findSnap(all, project, at(10.4, 0.3), ALL_SNAPS);
    assert.equal(s?.kind, 'end');
    assert.deepEqual(s?.p, P(10, 0, 2));
  });

  it('PNT: a drawn point', () => {
    assert.deepEqual(findSnap(all, project, at(20.5, 19.6), ALL_SNAPS)?.kind, 'pnt');
  });

  it('MID: the middle of a segment, with its height', () => {
    const s = findSnap([line], project, at(5.3, 0.2), only('mid'));
    assert.equal(s?.kind, 'mid');
    assert.ok(near(s!.p, P(5, 0, 1)));
    assert.equal(findSnap([line], project, at(2.6, 0.4), only('mid')), null);
  });

  it('CEN: the centre of a circle', () => {
    const s = findSnap(all, project, at(30.5, 0.5), ALL_SNAPS);
    assert.equal(s?.kind, 'cen');
    assert.deepEqual(s?.p, P(30, 0, 3));
  });

  it('INT: where two segments cross in plan, at their average height', () => {
    const s = findSnap(all, project, at(5.3, 0.4), only('int'));
    assert.equal(s?.kind, 'int');
    assert.ok(near(s!.p, P(5, 0, (1 + 4) / 2)));
  });

  it('NEA: the nearest place on a line (with its height) when no marker is near', () => {
    const s = findSnap(all, project, at(7.5, 0.5), only('nea', 'end', 'mid'));
    assert.equal(s?.kind, 'nea');
    assert.ok(near(s!.p, P(7.5, 0, 1.5)));
  });

  it('NEA on a circle', () => {
    const s = findSnap([circle], project, at(30, 5.4), only('nea'));
    assert.equal(s?.kind, 'nea');
    assert.ok(Math.abs(s!.p[1] - (O[1] + 5)) < 0.05 && Math.abs(s!.p[0] - (O[0] + 30)) < 0.05);
  });

  it('PER: the foot of the perpendicular from the last point onto a segment', () => {
    const from = P(3, 8, 0);
    const s = findSnap([line], project, at(3.4, 0.5), only('per'), { from });
    assert.equal(s?.kind, 'per');
    assert.ok(near(s!.p, P(3, 0, 0.6)));
    assert.equal(findSnap([line], project, at(3.4, 0.5), only('per')), null, 'no last point, no perpendicular');
  });

  it('a marker beats NEA, the nearest marker wins, and switched-off snaps are skipped', () => {
    assert.equal(findSnap(all, project, at(9.6, 0.1), ALL_SNAPS)?.kind, 'end');
    assert.equal(findSnap(all, project, at(9.6, 0.1), only('nea'))?.kind, 'nea');
    assert.equal(findSnap(all, project, at(10.4, 0.3), only('mid')), null);
  });

  it('the points of the object being drawn count as ends', () => {
    const s = findSnap([], project, at(50.2, 50.2), ALL_SNAPS, { extra: [P(50, 50, 7)] });
    assert.deepEqual(s?.p, P(50, 50, 7));
  });

  it('nothing near: no snap', () => {
    assert.equal(findSnap(all, project, at(15, 10), ALL_SNAPS), null);
  });
});

describe('snaps in a perspective view', () => {
  // A pinhole camera at 0,0,0 looking along +y, z up, 500 px focal length; null behind the camera.
  const persp = (p: V3) => (p[1] <= 0.01 ? null : { x: 500 + (500 * p[0]) / p[1], y: 300 - (500 * p[2]) / p[1] });
  const receding = { id: 9, type: 'line', geometry: { a: [-1, 2, -1] as V3, b: [3, 20, -1] as V3 } };

  it('NEA lands under the cursor on a line going away from the camera', () => {
    const m: V3 = [1, 11, -1]; // the line's 3D middle, which is not its middle on screen
    const s = findSnap([receding], persp, persp(m)!, only('nea'));
    assert.equal(s?.kind, 'nea');
    assert.ok(near(s!.p, m), `snapped to ${s!.p}, expected ${m}`);
  });

  it('NEA on a line with one end behind the camera snaps on its visible part', () => {
    const l = { id: 10, type: 'line', geometry: { a: [0, -5, -1] as V3, b: [0, 10, -1] as V3 } };
    const target: V3 = [0, 5, -1];
    const s = findSnap([l], persp, persp(target)!, only('nea'));
    assert.equal(s?.kind, 'nea');
    assert.ok(Math.abs(s!.p[1] - 5) < 1e-3, `snapped to ${s!.p}`);
  });
});

