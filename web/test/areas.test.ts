import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { workerStart } from '../src/areas/start.ts';
import { AREA_COLORS, areaExtent, scanTouchesArea, blockOf, entityTouches, nextColor, showsInArea } from '../src/areas/geom.ts';

const X = -487300; const Y = -1212548;
const sq: [number, number][] = [[X, Y], [X + 10, Y], [X + 10, Y + 10], [X, Y + 10]];

describe('area geometry in the browser', () => {
  it('objects touch the area like on the server', () => {
    assert.equal(entityTouches(sq, { type: 'point', geometry: { p: [X + 1, Y + 1, 0] } }), true);
    assert.equal(entityTouches(sq, { type: 'line', geometry: { a: [X - 5, Y + 5, 0], b: [X + 15, Y + 5, 0] } }), true);
    assert.equal(entityTouches(sq, { type: 'line', geometry: { a: [X - 5, Y + 5, 0], b: [X - 1, Y + 5, 0] } }), false);
  });
  it('an area view shows its own objects and whole-project objects touching it', () => {
    const area = { id: 7, polygon: sq };
    assert.equal(showsInArea(area, { areaId: 7, type: 'point', geometry: { p: [X + 50, Y, 0] } }), true);
    assert.equal(showsInArea(area, { areaId: 8, type: 'point', geometry: { p: [X + 1, Y + 1, 0] } }), false);
    assert.equal(showsInArea(area, { areaId: null, type: 'point', geometry: { p: [X + 1, Y + 1, 0] } }), true);
    assert.equal(showsInArea(area, { areaId: null, type: 'point', geometry: { p: [X + 50, Y, 0] } }), false);
  });
  it('a new area gets the first colour no other area uses', () => {
    assert.equal(nextColor([]), AREA_COLORS[0]);
    assert.equal(nextColor([AREA_COLORS[0], AREA_COLORS[2]]), AREA_COLORS[1]);
    assert.equal(nextColor(AREA_COLORS), AREA_COLORS[0]);
  });
  it('a scan reaches an area when its plan box touches the area’s box (like the server)', () => {
    const scan = (x0: number, x1: number) => ({ min: [X + x0, Y, 0] as [number, number, number], max: [X + x1, Y + 5, 9] as [number, number, number] });
    assert.equal(scanTouchesArea(scan(5, 20), sq), true);
    assert.equal(scanTouchesArea(scan(10, 20), sq), true); // touching the edge
    assert.equal(scanTouchesArea(scan(11, 20), sq), false);
    assert.equal(scanTouchesArea({ min: null, max: null }, sq), false); // not converted yet
  });
  it('the area extent is its polygon box and the heights of the scans it touches', () => {
    assert.deepEqual(areaExtent(sq, 250, 262), { min: [X, Y, 250], max: [X + 10, Y + 10, 262] });
    assert.deepEqual(areaExtent(sq, null, null), { min: [X, Y, 0], max: [X + 10, Y + 10, 0] });
  });
  it('the 3D block runs from the lowest to the highest point, at least 1 m tall', () => {
    const b = blockOf(sq, 250, 262);
    assert.deepEqual([b.bottom, b.top], [250, 262]);
    assert.equal(b.walls.length, 4);
    const flat = blockOf(sq, 250, 250);
    assert.ok(flat.top - flat.bottom >= 1);
  });
});

describe('where a worker starts in a project', () => {
  const a = (id: number) => ({ id });
  it('goes straight into their only area, chooses among several, or is told they have none', () => {
    assert.deepEqual(workerStart([a(4)]), { go: 4 });
    assert.deepEqual(workerStart([a(4), a(9)]), { choose: [4, 9] });
    assert.deepEqual(workerStart([]), { none: true });
  });
});
