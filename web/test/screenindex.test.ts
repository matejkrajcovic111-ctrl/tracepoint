// The objects near the cursor on screen. Hover highlighting and snapping projected every corner of every object on
// each mouse move: with a 25 000-object base map that was 76 ms a move on an office PC. The index projects each
// object once (per camera position and drawing) and hands the pickers only the objects whose box on screen comes
// within the pick radius, which gives the same answer, since every pick lies on the object within that radius.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ScreenIndex, screenPointsOf } from '../src/cad/screenindex.ts';
import { findSnap } from '../src/cad/snaps.ts';
import { pickLinework } from '../src/cad/vertexpoints.ts';

type V3 = [number, number, number];
type Ent = { id: number; type: 'point' | 'line' | 'polyline' | 'circle'; layerId: number; geometry: { p?: V3; a?: V3; b?: V3; v?: V3[]; c?: V3; r?: number } };
// A plan view: 1 m = 10 px, y down; nothing behind the camera except x < -1000.
const project = (p: V3) => (p[0] < -1000 ? null : { x: p[0] * 10, y: -p[1] * 10 });
const W = { width: 1000, height: 800 };

describe('ScreenIndex', () => {
  const ents: Ent[] = [
    { id: 1, type: 'point', layerId: 1, geometry: { p: [10, -10, 0] } },
    { id: 2, type: 'line', layerId: 1, geometry: { a: [0, -50, 0], b: [90, -50, 0] } },
    { id: 3, type: 'polyline', layerId: 1, geometry: { v: [[60, -5, 0], [70, -5, 0], [70, -15, 0]] } },
    { id: 4, type: 'circle', layerId: 1, geometry: { c: [30, -30, 0], r: 2 } },
    { id: 5, type: 'line', layerId: 1, geometry: { a: [-2000, 0, 0], b: [-1990, 0, 0] } }, // behind the camera
  ];
  const index = new ScreenIndex(ents, screenPointsOf, project, W);

  it('the objects whose box on screen is within the radius of the cursor', () => {
    assert.deepEqual(index.near({ x: 100, y: 100 }, 10).map((e) => e.id), [1]);
    assert.deepEqual(index.near({ x: 450, y: 505 }, 10).map((e) => e.id), [2]);
    assert.deepEqual(index.near({ x: 300, y: 300 }, 10).map((e) => e.id), [4], 'the circle by its centre');
    assert.deepEqual(index.near({ x: 650, y: 100 }, 10).map((e) => e.id), [3], 'inside the polyline box');
    assert.deepEqual(index.near({ x: 900, y: 750 }, 10), []);
  });

  it('a line running behind the camera is found anywhere along its visible part (and NEA snaps there)', () => {
    const l: Ent = { id: 9, type: 'line', layerId: 1, geometry: { a: [10, -50, 0], b: [-2000, -50, 0] } };
    const ix = new ScreenIndex([l], screenPointsOf, project, W);
    const cursor = { x: 50, y: 500 }; // x = 5 m: on the line, 50 px from its visible end
    assert.deepEqual(ix.near(cursor, 10).map((e) => e.id), [9]);
    const s = findSnap(ix.near(cursor, 10), project, cursor, { pnt: false, end: false, mid: false, cen: false, int: false, per: false, nea: true });
    assert.equal(s?.kind, 'nea');
    assert.ok(Math.abs(s!.p[0] - 5) < 0.01, `snapped at x ${s!.p[0]}`);
  });

  it('nothing for objects that are not on screen at all', () => {
    for (const c of [{ x: 0, y: 0 }, { x: 10, y: 0 }]) assert.ok(!index.near(c, 10).some((e) => e.id === 5));
  });

  it('each object once, in the order given', () => {
    const big: Ent[] = [{ id: 9, type: 'line', layerId: 1, geometry: { a: [0, 0, 0], b: [99, -79, 0] } }, ...ents];
    const ix = new ScreenIndex(big, screenPointsOf, project, W);
    assert.deepEqual(ix.near({ x: 100, y: 100 }, 10).map((e) => e.id), [9, 1]);
  });

  it('the same hover pick and snap as asking every object, over a large random drawing', () => {
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const many: Ent[] = [];
    for (let i = 0; i < 3000; i++) {
      const x = rnd() * 100, y = -rnd() * 80;
      const k = i % 4;
      if (k === 0) many.push({ id: i, type: 'point', layerId: 1, geometry: { p: [x, y, rnd()] } });
      if (k === 1) many.push({ id: i, type: 'line', layerId: 1, geometry: { a: [x, y, 0], b: [x + rnd() * 5, y - rnd() * 5, 1] } });
      if (k === 2) many.push({ id: i, type: 'polyline', layerId: 1, geometry: { v: [[x, y, 0], [x + 2, y, 0], [x + 2, y - 3, 0]] } });
      if (k === 3) many.push({ id: i, type: 'circle', layerId: 1, geometry: { c: [x, y, 0], r: rnd() * 3 } });
    }
    const ix = new ScreenIndex(many, screenPointsOf, project, W);
    const on = { end: true, mid: true, pnt: true, cen: true, nea: true, per: true, int: true };
    for (let k = 0; k < 300; k++) {
      const c = { x: rnd() * 1000, y: rnd() * 800 };
      const lines = many.filter((e) => e.type === 'line' || e.type === 'polyline');
      assert.equal(pickLinework(ix.near(c, 8).filter((e) => e.type === 'line' || e.type === 'polyline') as never, project, c, 8)?.id,
        pickLinework(lines as never, project, c, 8)?.id, `hover at ${c.x},${c.y}`);
      const from: V3 = [50, -40, 0];
      assert.deepEqual(findSnap(ix.near(c, 10) as never, project, c, on, { from }), findSnap(many as never, project, c, on, { from }), `snap at ${c.x},${c.y}`);
    }
  });
});
