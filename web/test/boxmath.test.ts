import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  angleAround, contains, fitBox, lineParam, moveFace, planeHit, rayFace, toBoxLocal, verticalEdges, type Box,
} from '../src/viewer/boxmath.ts';

const close = (a: number[], b: number[], eps = 1e-9) => a.every((v, i) => Math.abs(v - b[i]) < eps);

describe('fitBox', () => {
  it('wraps all extents with a small margin', () => {
    const b = fitBox([{ min: [-487500, -1212700, 250], max: [-487400, -1212650, 270] }, { min: [-487450, -1212720, 255], max: [-487420, -1212690, 260] }])!;
    assert.ok(close(b.center, [-487450, -1212685, 260]));
    assert.ok(b.size[0] > 100 && b.size[0] < 100.5);
    assert.ok(b.size[1] > 70 && b.size[1] < 70.5);
    assert.equal(b.yaw, 0);
    assert.equal(fitBox([]), null);
  });
});

describe('contains', () => {
  const box: Box = { center: [10, 20, 0], size: [10, 2, 2], yaw: Math.PI / 2 };
  it('respects the rotation', () => {
    assert.equal(contains(box, [10, 24, 0]), true);  // 10 m side now runs along y
    assert.equal(contains(box, [14, 20, 0]), false);
    assert.ok(close(toBoxLocal(box, [10, 24, 0]), [4, 0, 0]));
  });
});

describe('rayFace', () => {
  const box: Box = { center: [0, 0, 0], size: [2, 4, 6], yaw: 0 };
  it('finds the face a ray enters through', () => {
    const hit = rayFace(box, [10, 0.5, 0], [-1, 0, 0])!;
    assert.equal(hit.axis, 0);
    assert.equal(hit.sign, 1);
    assert.ok(close(hit.point, [1, 0.5, 0]));
    assert.ok(close(hit.normal, [1, 0, 0]));
  });
  it('from inside, finds the face it leaves through', () => {
    const hit = rayFace(box, [0, 0, 0], [0, 0, -1])!;
    assert.equal(hit.axis, 2);
    assert.equal(hit.sign, -1);
    assert.ok(close(hit.point, [0, 0, -3]));
  });
  it('misses when the ray passes by or points away', () => {
    assert.equal(rayFace(box, [10, 5, 0], [-1, 0, 0]), null);
    assert.equal(rayFace(box, [10, 0, 0], [1, 0, 0]), null);
  });
  it('works for a rotated box', () => {
    const r: Box = { center: [0, 0, 0], size: [2, 4, 6], yaw: Math.PI / 2 };
    const hit = rayFace(r, [10, 0, 0], [-1, 0, 0])!; // the 4 m side now faces +x
    assert.equal(hit.axis, 1);
    assert.ok(close(hit.point, [2, 0, 0]));
    assert.ok(close(hit.normal, [1, 0, 0], 1e-12) || close(hit.normal, [1, 0, 0], 1e-9));
  });
});

describe('drag helpers', () => {
  it('lineParam finds the point on a face normal closest to the cursor ray', () => {
    // Line along +x through the origin; a ray coming down at x = 3.
    assert.ok(Math.abs(lineParam([3, 0, 10], [0, 0, -1], [0, 0, 0], [1, 0, 0])! - 3) < 1e-9);
    assert.equal(lineParam([0, 0, 10], [1, 0, 0], [0, 0, 0], [1, 0, 0]), null);
  });
  it('planeHit meets a plane in front of the camera only', () => {
    assert.ok(close(planeHit([1, 2, 10], [0, 0, -1], [0, 0, 0], [0, 0, 1])!, [1, 2, 0]));
    assert.equal(planeHit([1, 2, 10], [0, 0, 1], [0, 0, 0], [0, 0, 1]), null);
  });
  it('moveFace moves one side and keeps the opposite one', () => {
    const b: Box = { center: [0, 0, 0], size: [2, 2, 2], yaw: 0 };
    const m = moveFace(b, 0, [1, 0, 0], 3);
    assert.ok(close(m.size, [5, 2, 2]));
    assert.ok(close(m.center, [1.5, 0, 0])); // left side still at -1
    const tiny = moveFace(b, 0, [1, 0, 0], -10);
    assert.ok(tiny.size[0] > 0);
  });
  it('verticalEdges and angleAround', () => {
    const b: Box = { center: [0, 0, 0], size: [2, 2, 4], yaw: 0 };
    const e = verticalEdges(b);
    assert.equal(e.length, 4);
    assert.ok(close(e[0][0], [-1, -1, -2]) && close(e[0][1], [-1, -1, 2]));
    assert.ok(Math.abs(angleAround(b, [0, 5, 0]) - Math.PI / 2) < 1e-12);
  });
});

describe('boxTouchesExtent', async () => {
  const { boxTouchesExtent } = await import('../src/viewer/boxmath.ts');
  it('matches the server rule', () => {
    const b: Box = { center: [0, 0, 0], size: [2, 2, 2], yaw: 0.3 };
    assert.equal(boxTouchesExtent(b, [0.5, 0.5, -5], [3, 3, 5]), true);
    assert.equal(boxTouchesExtent(b, [5, 5, -5], [6, 6, 5]), false);
    assert.equal(boxTouchesExtent(b, [-1, -1, 1], [1, 1, 3]), true);
    assert.equal(boxTouchesExtent(b, [-1, -1, 1.1], [1, 1, 3]), false);
  });
});
