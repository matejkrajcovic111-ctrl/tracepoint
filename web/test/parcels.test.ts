// Cadastre parcels in the 3D view: the cadastre's corners keep their exact x and y; points added along an edge lie on
// that straight edge (so the line can follow the ground); only the height is created, from the scans' ground surfaces.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { densifyRing, flatHeight, labelPoint, makeHeight, parcelSegments, LIFT } from '../src/viewer/parcels.ts';
import type { GroundGrid } from '../src/viewer/groundlookup.ts';

const RING: [number, number][] = [[-577479.41021492, -1277748.12556863], [-577474.10021506, -1277745.73556782], [-577473.26021496, -1277751.04556844], [-577479.41021492, -1277748.12556863]];

describe('densifyRing', () => {
  const d = densifyRing(RING, 1);
  it('keeps every cadastre corner bit-exact, in order, closed', () => {
    for (const c of RING) assert.ok(d.some((p) => p[0] === c[0] && p[1] === c[1]), `corner ${c} kept exactly`);
    assert.deepEqual(d[0], RING[0]);
    assert.deepEqual(d.at(-1), RING[0]);
  });
  it('adds points on the straight edges, at most 1 m apart', () => {
    for (let i = 1; i < d.length; i++) assert.ok(Math.hypot(d[i][0] - d[i - 1][0], d[i][1] - d[i - 1][1]) <= 1 + 1e-9);
    // Every point lies on one of the cadastre's edges (cross product ~ 0).
    for (const p of d) {
      const on = RING.slice(1).some((b, k) => {
        const a = RING[k];
        const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const t = ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (len * len);
        return Math.abs(cross / len) < 1e-6 && t >= -1e-9 && t <= 1 + 1e-9;
      });
      assert.ok(on, `${p} is on an edge`);
    }
    assert.ok(d.length > RING.length, 'edges of ~6 m got points between the corners');
  });
  it('closes an open ring with its last edge', () => {
    const open = densifyRing([[0, 0], [2, 0], [2, 2]], 1);
    assert.deepEqual(open.at(-1), [0, 0]);
  });
});

describe('makeHeight', () => {
  // A 3 × 2 grid of 1 m cells from (10, 20); one cell without ground.
  const grid: GroundGrid = { x0: 10, y0: 20, cell: 1, nx: 3, ny: 2, heights: Float32Array.from([1, 2, 3, 4, NaN, 6]) };
  const z = makeHeight([grid], -7);
  it(`the ground cell under the point, ${LIFT} m up`, () => {
    assert.equal(z(11.5, 20.5), 2 + LIFT);
    assert.equal(z(12.5, 21.5), 6 + LIFT);
  });
  it('beyond the surface: the nearest cell (the 30 m margin)', () => {
    assert.equal(z(50, 20.2), 3 + LIFT);
    assert.equal(z(0, 25), 4 + LIFT);
  });
  it('a cell without ground: the nearest cell that has some', () => {
    const v = z(11.5, 21.5);
    assert.ok([2, 4, 6].map((h) => h + LIFT).includes(v), String(v));
  });
  it('no surface at all: the fallback height', () => assert.equal(makeHeight([], -7)(0, 0), -7));
});

describe('parcelSegments', () => {
  it('scene coordinates relative to the project origin, one pair per edge piece', () => {
    const o: [number, number, number] = [-577000, -1277000, 200];
    const seg = parcelSegments([{ rings: [[[-577000, -1277000], [-576998, -1277000]]] }], o, () => 5, 1);
    // 2 m edge → 2 pieces, then the closing edge back → 2 more: 4 pieces × 2 ends × 3 numbers.
    assert.equal(seg.length, 4 * 6);
    assert.deepEqual([...seg.slice(0, 6)], [0, 0, 5, 1, 0, 5]);
  });
});

describe('labelPoint', () => {
  // An L-shaped parcel 1 km long; its own label point far from the cloud (which covers 0…20 m).
  const L: [number, number][] = [[0, 0], [1000, 0], [1000, 10], [10, 10], [10, 300], [0, 300], [0, 0]];
  const near = [{ min: [-30, -30], max: [50, 50] }];
  it("keeps the cadastre's point when it lies near the clouds", () => {
    assert.deepEqual(labelPoint({ rings: [L], point: [5, 20], box: [0, 0, 1000, 300] }, near), [5, 20]);
  });
  it('otherwise a point inside the parcel, near the clouds', () => {
    const p = labelPoint({ rings: [L], point: [600, 5], box: [0, 0, 1000, 300] }, near);
    assert.ok(p[0] >= -30 && p[0] <= 50 && p[1] >= -30 && p[1] <= 50, `near the clouds: ${p}`);
    const inside = (p[1] >= 0 && p[1] <= 10 && p[0] >= 0 && p[0] <= 1000) || (p[0] >= 0 && p[0] <= 10 && p[1] >= 0 && p[1] <= 300);
    assert.ok(inside, `inside the parcel: ${p}`);
  });
  it('a hole is not inside', () => {
    const outer: [number, number][] = [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]];
    const hole: [number, number][] = [[10, 10], [90, 10], [90, 90], [10, 90], [10, 10]];
    const p = labelPoint({ rings: [outer, hole], point: [500, 500], box: [0, 0, 100, 100] }, [{ min: [20, 20], max: [80, 80] }]);
    assert.ok(p[0] < 10 || p[0] > 90 || p[1] < 10 || p[1] > 90, `not in the hole: ${p}`);
  });
});

describe('flat parcels', () => {
  it('one height for every parcel: the median ground height at their corners', () => {
    const zs: Record<string, number> = { '0,0': 1, '10,0': 2, '10,10': 3, '0,10': 100 };
    const z = flatHeight([{ rings: [[[0, 0], [10, 0], [10, 10], [0, 10]]] }], [0, 0, 0], (x, y) => zs[`${x},${y}`]);
    assert.equal(z, 2.5);
  });
  it('the edges stay straight: one piece per edge, all at that height', () => {
    const seg = parcelSegments([{ rings: [[[0, 0], [10, 0], [10, 10]]] }], [0, 0, 0], () => 7, Infinity);
    assert.equal(seg.length, 3 * 6, 'three edges (closed), no added points');
    for (let i = 2; i < seg.length; i += 3) assert.equal(seg[i], 7);
  });
});

