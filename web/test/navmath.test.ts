import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { direction, len, orbit, pan, PITCH_LIMIT, sub, TOP_PITCH, topDown, worldPerPixel, zoom, type Pose, type V3 } from '../src/viewer/navmath.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const nearV = (a: V3, b: V3, eps = 1e-9) => a.forEach((v, i) => near(v, b[i], eps));

describe('navigation maths', () => {
  it('top lock: any pose becomes a straight-down view of the spot it looked at, from the same distance', () => {
    const pose: Pose = { position: [0, -100, 100], yaw: 0.3, pitch: -Math.PI / 4 };
    const dist = Math.hypot(100, 100);
    const target: V3 = pose.position.map((v, i) => v + direction(pose.yaw, pose.pitch)[i] * dist) as V3;
    const top = topDown(pose, dist);
    near(top.pitch, TOP_PITCH);
    near(top.yaw, 0.3);
    nearV(top.position, [target[0], target[1], target[2] + dist], 1e-6);
    // Already straight down: left alone (panning and zooming keep their exact pose).
    const again = topDown(top, 5);
    assert.deepEqual(again, top);
    near(TOP_PITCH, -PITCH_LIMIT);
  });

  it('follows Potree: yaw 0 / pitch 0 looks along +Y, positive pitch looks up', () => {
    nearV(direction(0, 0), [0, 1, 0]);
    nearV(direction(Math.PI / 2, 0), [-1, 0, 0]);
    assert.ok(direction(0, 0.3)[2] > 0);
  });

  it('orbit keeps the distance to the pivot and the pivot at the same screen spot', () => {
    const pivot: V3 = [-487450.5, -1212620.25, 268.9]; // national grid values, as in real projects
    const start: Pose = { position: [pivot[0], pivot[1] - 50, pivot[2] + 20], yaw: 0, pitch: -Math.atan2(20, 50) };
    const after = orbit(start, pivot, 0.7, -0.2);
    near(len(sub(after.position, pivot)), len(sub(start.position, pivot)), 1e-6);
    // the camera still looks straight at the pivot
    const toPivot = sub(pivot, after.position);
    nearV(direction(after.yaw, after.pitch), toPivot.map((v) => v / len(toPivot)) as V3, 1e-9);
  });

  it('orbit stops at straight down / straight up', () => {
    const p = orbit({ position: [0, -10, 0], yaw: 0, pitch: 0 }, [0, 0, 0], 0, -5);
    near(p.pitch, -PITCH_LIMIT);
  });

  it('pan moves the scene with the mouse', () => {
    const pose: Pose = { position: [0, 0, 0], yaw: 0, pitch: 0 };
    const p = pan(pose, 100, 0, 0.01); // drag right by 100 px
    nearV(p.position, [-1, 0, 0]); // camera goes left, so the scene goes right
    const q = pan(pose, 0, 100, 0.01); // drag down
    nearV(q.position, [0, 0, 1]);
  });

  it('worldPerPixel matches the frustum height', () => {
    near(worldPerPixel(10, 90, 1000) * 1000, 20, 1e-9);
  });

  it('zoom approaches the target without passing it, and backs off symmetrically', () => {
    const pose: Pose = { position: [0, 0, 0], yaw: 0, pitch: 0 };
    const target: V3 = [0, 100, 0];
    const zin = zoom(pose, target, 1);
    near(zin.position[1], 18);
    const back = zoom(zin, target, -1);
    near(back.position[1], 0, 1e-9);
    const many = zoom(pose, target, 200);
    near(len(sub(target, many.position)), 0.05);
  });
});

describe('lookAt (double-click zoom)', () => {
  it('puts the camera at the distance, looking at the target', async () => {
    const { lookAt, direction } = await import('../src/viewer/navmath.ts');
    const p = lookAt([0, -100, 50], [10, 20, 5], 12);
    const d = direction(p.yaw, p.pitch);
    const back = [p.position[0] + d[0] * 12, p.position[1] + d[1] * 12, p.position[2] + d[2] * 12];
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(back[k] - [10, 20, 5][k]) < 1e-9);
    assert.ok(Math.hypot(p.position[0] - 10, p.position[1] - 20, p.position[2] - 5) - 12 < 1e-9);
  });
});

describe('blendPose (smooth double-click flight)', () => {
  it('starts at a, ends at b, turns the short way and eases', async () => {
    const { blendPose, easeInOut } = await import('../src/viewer/navmath.ts');
    const a = { position: [0, 0, 0] as V3, yaw: 3, pitch: 0 }, b = { position: [10, 0, 20] as V3, yaw: -3, pitch: -1 };
    nearV(blendPose(a, b, 0).position, a.position);
    near(blendPose(a, b, 1).yaw, 3 + (2 * Math.PI - 6));
    nearV(blendPose(a, b, 0.5).position, [5, 0, 10]);
    near(blendPose(a, b, 0.5).pitch, -0.5);
    near(easeInOut(0), 0); near(easeInOut(1), 1); near(easeInOut(0.5), 0.5);
    assert.ok(easeInOut(0.1) < 0.1 && easeInOut(0.9) > 0.9);
  });
});
