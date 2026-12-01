// Detail while moving: on a slow computer a moving view drops points until its frames are quick again, and gets
// them all back as soon as it stops; a fast computer never notices.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MotionBudget, MIN_SCALE, RESTORE_AFTER_MS, TARGET_MS } from '../src/viewer/motionbudget.ts';

describe('MotionBudget', () => {
  it('a fast computer keeps every point while moving', () => {
    const b = new MotionBudget();
    for (let t = 0; t < 2000; t += 16) assert.equal(b.next(t, true, 8), 1);
  });

  it('slow frames while moving drop points, step by step, down to MIN_SCALE at most', () => {
    const b = new MotionBudget();
    const first = b.next(0, true, 100);
    assert.ok(first < 1 && first >= 0.5, String(first));
    let s = first;
    for (let t = 16; t < 3000; t += 16) {
      const n = b.next(t, true, 100);
      assert.ok(n <= s, 'never back up while still too slow');
      s = n;
    }
    assert.equal(s, MIN_SCALE);
  });

  it('settles where frames are quick enough, and climbs back when they are quicker', () => {
    const b = new MotionBudget();
    let s = 1;
    // A frame costs about 100 ms at full detail and proportionally less with fewer points.
    for (let t = 0; t < 4000; t += 16) s = b.next(t, true, 5 + 95 * s);
    const cost = 5 + 95 * s;
    assert.ok(cost <= TARGET_MS * 1.1 && cost >= TARGET_MS * 0.4, `settled at ${s.toFixed(2)} (${cost.toFixed(0)} ms)`);
    for (let t = 4000; t < 8000; t += 16) s = b.next(t, true, 10);
    assert.equal(s, 1, 'quick frames bring everything back');
  });

  it(`everything comes back ${RESTORE_AFTER_MS} ms after the view stops, not on a single still frame mid-drag`, () => {
    const b = new MotionBudget();
    let s = 1;
    const last = 992; // the last frame that moved
    for (let t = 0; t <= last; t += 16) s = b.next(t, true, 100);
    assert.ok(s < 1);
    assert.equal(b.next(last + 16, false, 100), s, 'one frame without movement (mouse events are not every frame)');
    assert.equal(b.next(last + RESTORE_AFTER_MS, false, 100), s);
    assert.equal(b.next(last + RESTORE_AFTER_MS + 16, false, 100), 1);
  });
});
