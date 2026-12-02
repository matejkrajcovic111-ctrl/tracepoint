// Drawing a work area: corners snap exactly to the corners and edges of the other areas as they show on screen.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { snapToAreas, type Outline } from '../src/areas/snap.ts';

const o: Outline = { plan: [[100, 200], [110, 200], [110, 210]], screen: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] };

describe('snapping to work-area outlines', () => {
  it('snaps to a corner within 10 px, giving its exact plan coordinates', () => {
    assert.deepEqual(snapToAreas({ x: 96, y: 4 }, [o]), { p: [110, 200], kind: 'corner', px: { x: 100, y: 0 } });
  });
  it('a corner beats a nearer edge', () => {
    assert.equal(snapToAreas({ x: 92, y: 1 }, [o])?.kind, 'corner');
  });
  it('snaps to an edge: the point lies on the plan edge', () => {
    const s = snapToAreas({ x: 50, y: 6 }, [o])!;
    assert.equal(s.kind, 'edge');
    assert.ok(Math.abs(s.p[1] - 200) < 1e-9 && Math.abs(s.p[0] - 105) < 1e-9, JSON.stringify(s.p));
    assert.deepEqual(s.px, { x: 50, y: 0 });
  });
  it('the closing edge (last corner back to the first) counts too', () => {
    const s = snapToAreas({ x: 45, y: 55 }, [o])!;
    assert.equal(s.kind, 'edge');
    assert.ok(Math.abs(s.p[0] - 105) < 1e-9 && Math.abs(s.p[1] - 205) < 1e-9, JSON.stringify(s.p));
  });
  it('nothing beyond 10 px; corners behind the camera and their edges are skipped', () => {
    assert.equal(snapToAreas({ x: 50, y: 30 }, [o]), null);
    const behind: Outline = { plan: o.plan, screen: [null, { x: 100, y: 0 }, { x: 100, y: 100 }] };
    assert.equal(snapToAreas({ x: 2, y: 2 }, [behind]), null);
    assert.equal(snapToAreas({ x: 50, y: 3 }, [behind]), null);
  });
  it('the nearest edge of several outlines wins', () => {
    const b: Outline = { plan: [[0, 0], [1, 0], [1, 1]], screen: [{ x: 0, y: 8 }, { x: 100, y: 8 }, { x: 100, y: 300 }] };
    assert.deepEqual(snapToAreas({ x: 50, y: 6 }, [o, b])!.p, [0.5, 0]);
  });
});
