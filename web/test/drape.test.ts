// Drawing a work area: the other areas' corners are draped on the cloud. A corner's ground height does not depend on
// the view, so it is picked once and kept; each round picks only a few corners still missing, on screen.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DrapeCache } from '../src/areas/drape.ts';

const sq = { id: 1, polygon: [[0, 0], [10, 0], [10, 10], [0, 10]] as [number, number][], minZ: 100 };
const onScreen = (p: [number, number, number]) => ({ x: p[0], y: p[1] });

describe('draping area outlines on the cloud', () => {
  it('uses the lowest scan height until a corner is picked, then keeps the picked height', () => {
    const c = new DrapeCache(10);
    assert.deepEqual(c.heights(sq), [100, 100, 100, 100]);
    let picks = 0;
    c.update([sq], onScreen, (x, y) => { picks++; return [x, y, 105]; });
    assert.equal(picks, 4);
    assert.deepEqual(c.heights(sq), [105, 105, 105, 105]);
    c.update([sq], onScreen, () => { picks++; return null; });
    assert.equal(picks, 4, 'found corners are not picked again');
  });
  it('picks at most the budget per round, and only corners on screen', () => {
    const c = new DrapeCache(2);
    let picks = 0;
    c.update([sq], (p) => (p[0] === 0 && p[1] === 0 ? null : onScreen(p)), (x, y) => { picks++; return [x, y, 101]; });
    assert.equal(picks, 2);
    c.update([sq], (p) => (p[0] === 0 && p[1] === 0 ? null : onScreen(p)), (x, y) => { picks++; return [x, y, 101]; });
    assert.equal(picks, 3, 'the corner behind the camera waits');
    assert.deepEqual(c.heights(sq), [100, 101, 101, 101]);
  });
  it('a hit away from the corner (another surface in front) does not count', () => {
    const c = new DrapeCache(10);
    c.update([sq], onScreen, (x, y) => [x + 2, y, 130]);
    assert.deepEqual(c.heights(sq), [100, 100, 100, 100]);
  });
  it('a changed outline starts over', () => {
    const c = new DrapeCache(10);
    c.update([sq], onScreen, (x, y) => [x, y, 105]);
    const moved = { ...sq, polygon: [[0, 0], [20, 0], [20, 20]] as [number, number][] };
    assert.deepEqual(c.heights(moved), [100, 100, 100]);
  });
});
