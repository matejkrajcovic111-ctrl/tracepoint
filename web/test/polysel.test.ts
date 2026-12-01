import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { boxCorners, pointInPolygon, reachesPolygons } from '../src/polysel.ts';

// A camera at the origin looking down -Z (column-major): NDC = (x / -z, y / -z).
const LOOK = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0];
const SQ = [{ m: LOOK, poly: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] as [number, number][] }];

describe('polygon selection in the browser', () => {
  it('point in polygon (even-odd, concave)', () => {
    const L: [number, number][] = [[-1, -1], [1, -1], [1, 0], [0, 0], [0, 1], [-1, 1]];
    assert.equal(pointInPolygon(-0.5, 0.5, L), true);
    assert.equal(pointInPolygon(0.5, 0.5, L), false);
  });
  it('the 8 corners of an extent', () => {
    assert.equal(boxCorners([0, 0, 0], [1, 2, 3]).length, 8);
    assert.deepEqual(boxCorners([0, 0, 0], [1, 2, 3])[7], [1, 2, 3]);
  });
  it('a scan the polygon reaches (in front, overlapping on screen) is picked', () => {
    assert.equal(reachesPolygons(boxCorners([-1, -1, -20], [1, 1, -10]), SQ), true);
    assert.equal(reachesPolygons(boxCorners([-100, -100, -20], [100, 100, -10]), SQ), true, 'polygon inside a big scan');
  });
  it('a scan beside it on screen, or wholly behind the camera, is not', () => {
    assert.equal(reachesPolygons(boxCorners([5, 5, -2], [6, 6, -1]), SQ), false);
    assert.equal(reachesPolygons(boxCorners([-1, -1, 1], [1, 1, 5]), SQ), false);
  });
  it('a scan around the camera (partly behind it) is picked to be safe', () => {
    assert.equal(reachesPolygons(boxCorners([-50, -50, -50], [50, 50, 50]), SQ), true);
  });
});
