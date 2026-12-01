// The 3D view is drawn only when something changed: a full frame of a dense cloud costs an office PC 70-100 ms,
// and drawing an unchanged picture 60 times a second kept the processor busy and the page sluggish.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RedrawGate, IDLE_REDRAW_MS, LOADING_MAX_GAP_MS, SETTLE_MS } from '../src/viewer/redraw.ts';

const CAM = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1];
const moved = () => { const c = [...CAM]; c[12] += 0.001; return c; };

/** A gate that has drawn once and then stayed idle past the settle time. */
function settled() {
  const g = new RedrawGate();
  g.shouldDraw(0, CAM, false);
  return g;
}

describe('RedrawGate', () => {
  it('draws the first frame', () => assert.equal(new RedrawGate().shouldDraw(0, CAM, false), true));

  it('skips frames when nothing changed', () => {
    const g = settled();
    assert.equal(g.shouldDraw(SETTLE_MS + 16, CAM, false), false);
    assert.equal(g.shouldDraw(SETTLE_MS + 500, CAM, false), false);
  });

  it('draws when the camera moved, and a little longer (what it uncovered starts loading)', () => {
    const g = settled();
    const t = SETTLE_MS + 100;
    assert.equal(g.shouldDraw(t, moved(), false), true);
    assert.equal(g.shouldDraw(t + 16, moved(), false), true, 'still within the settle time');
    assert.equal(g.shouldDraw(t + SETTLE_MS + 1, moved(), false), false);
  });

  it('draws while something is busy (points loading, a glide), and settles after', () => {
    const g = settled();
    const t = SETTLE_MS + 100;
    assert.equal(g.shouldDraw(t, CAM, true), true);
    assert.equal(g.shouldDraw(t + 16, CAM, true), true);
    assert.equal(g.shouldDraw(t + 32, CAM, false), true, 'the last loaded points still have to show');
    assert.equal(g.shouldDraw(t + 32 + SETTLE_MS + 1, CAM, false), false);
  });

  it('invalidate: the next frame is drawn, and for ms after it', () => {
    const g = settled();
    const t = SETTLE_MS + 100;
    g.invalidate(t);
    assert.equal(g.shouldDraw(t + 16, CAM, false), true);
    assert.equal(g.shouldDraw(t + 32, CAM, false), false);
    g.invalidate(t + 40, 200);
    assert.equal(g.shouldDraw(t + 100, CAM, false), true);
    assert.equal(g.shouldDraw(t + 200, CAM, false), true);
    assert.equal(g.shouldDraw(t + 241, CAM, false), false);
  });

  it(`draws at least every ${IDLE_REDRAW_MS} ms anyway (a change nobody reported shows late, not never)`, () => {
    const g = settled();
    assert.equal(g.shouldDraw(IDLE_REDRAW_MS - 1, CAM, false), false);
    assert.equal(g.shouldDraw(IDLE_REDRAW_MS, CAM, false), true);
    assert.equal(g.shouldDraw(IDLE_REDRAW_MS + 16, CAM, false), false);
  });

  it('while only loading, a slow frame is drawn less often (the time goes to the loading)', () => {
    const g = settled();
    let t = SETTLE_MS + 100;
    g.drawCost(100); // an office PC at a dense spot
    assert.equal(g.shouldDraw(t, CAM, false, true), true, 'the first loading frame');
    assert.equal(g.shouldDraw(t + 16, CAM, false, true), false);
    assert.equal(g.shouldDraw(t + 200, CAM, false, true), false);
    assert.equal(g.shouldDraw(t + LOADING_MAX_GAP_MS, CAM, false, true), true);
    // A fast computer keeps drawing (almost) every frame while loading.
    g.drawCost(5);
    t += LOADING_MAX_GAP_MS;
    assert.equal(g.shouldDraw(t + 16, CAM, false, true), true);
    assert.equal(g.shouldDraw(t + 32, CAM, false, true), true);
  });

  it('a moving camera is drawn every frame however slow (loading or not)', () => {
    const g = settled();
    g.drawCost(100);
    const t = SETTLE_MS + 100;
    for (let i = 0; i < 5; i++) {
      const c = [...CAM]; c[12] += i + 1;
      assert.equal(g.shouldDraw(t + i * 16, c, false, true), true, `frame ${i}`);
    }
  });

  it('after loading ends, one more frame shows the last points', () => {
    const g = settled();
    g.drawCost(100);
    const t = SETTLE_MS + 100;
    assert.equal(g.shouldDraw(t, CAM, false, true), true);
    assert.equal(g.shouldDraw(t + 16, CAM, false, false), true);
    assert.equal(g.shouldDraw(t + 32, CAM, false, false), false);
  });

  it('compares the camera by value, not by array identity', () => {
    const g = settled();
    assert.equal(g.shouldDraw(SETTLE_MS + 50, [...CAM], false), false);
  });
});
