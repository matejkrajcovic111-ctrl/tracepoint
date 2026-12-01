import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { exitPose, photoFades, transitionMs } from '../src/viewer/phototransition.ts';
import { direction } from '../src/viewer/navmath.ts';

describe('transitionMs', () => {
  it('takes longer the further it goes, within limits (like the double-click flight)', () => {
    assert.ok(transitionMs(3) >= 450 && transitionMs(3) < transitionMs(30));
    assert.equal(transitionMs(0), 450);
    assert.equal(transitionMs(10_000), 1100);
  });
});

describe('photoFades', () => {
  it('from the 3D view: the photos fade in over the second half of the flight', () => {
    assert.deepEqual(photoFades(0, false), { incoming: 0, outgoing: 0 });
    assert.equal(photoFades(0.4, false).incoming, 0);
    assert.equal(photoFades(1, false).incoming, 1);
  });
  it('from spot to spot: the old photos give way to the new ones all the way', () => {
    const mid = photoFades(0.5, true);
    assert.ok(mid.incoming > 0.2 && mid.incoming < 0.8 && Math.abs(mid.incoming + mid.outgoing - 1) < 1e-9);
    assert.deepEqual(photoFades(1, true), { incoming: 1, outgoing: 0 });
  });
});

describe('exitPose', () => {
  it('backs out of the spot and rises above it, looking down at the spot the way you looked', () => {
    const c: [number, number, number] = [100, 200, 50];
    const p = exitPose(c, 0.3, 0.2);
    assert.ok(p.position[2] > c[2] + 3, 'above the ball');
    const back = [p.position[0] - c[0], p.position[1] - c[1]];
    const fwd = direction(0.3, 0);
    assert.ok(back[0] * fwd[0] + back[1] * fwd[1] < -3, 'behind it');
    assert.ok(p.pitch < -0.3, 'looking down');
    assert.ok(Math.abs(p.yaw - 0.3) < 1e-9, 'facing the same way');
  });
});
