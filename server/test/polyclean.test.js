// Polygon cleaning (masters): a polygon drawn on the screen, with the camera it was drawn from, selects every point
// in front of the camera whose projection lies inside it (whole depth, like 3Dsurvey).
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { polygonsContain, validatePolygons } from '../lib/clean.js';
import { startInstance, teamProject } from './helpers.js';

const O = [-487000, -1212000, 250];
// Column-major 4×4. A camera at the origin looking down -Z: x' = x, y' = y, w = -z (so NDC = x/-z, y/-z).
const LOOK_DOWN_Z = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0];
const SQUARE = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
const at = (x, y, z) => [O[0] + x, O[1] + y, O[2] + z];

describe('polygon selection', () => {
  const inside = polygonsContain(validatePolygons([{ m: LOOK_DOWN_Z, poly: SQUARE }]), O);
  it('selects points in front of the camera inside the polygon, however far', () => {
    assert.equal(inside(...at(0.4, 0.4, -1)), true);
    assert.equal(inside(...at(40, -40, -100)), true);
    assert.equal(inside(...at(0.6, 0, -1)), false);
  });
  it('never selects points behind the camera (or at its plane)', () => {
    assert.equal(inside(...at(0.1, 0.1, 1)), false);
    assert.equal(inside(...at(0, 0, 0)), false);
  });
  it('several polygons: their union; a concave polygon by even-odd', () => {
    const L = [[-1, -1], [1, -1], [1, 0], [0, 0], [0, 1], [-1, 1]];
    const two = polygonsContain(validatePolygons([{ m: LOOK_DOWN_Z, poly: L }, { m: LOOK_DOWN_Z, poly: [[2, 2], [3, 2], [3, 3]] }]), O);
    assert.equal(two(...at(0.5, 0.5, -1)), false, 'in the notch of the L');
    assert.equal(two(...at(-0.5, 0.5, -1)), true);
    assert.equal(two(...at(2.9, 2.1, -1)), true, 'in the second polygon');
  });
  it('rejects bad input with readable errors', () => {
    assert.throws(() => validatePolygons([]), /1 to 20 polygons/);
    assert.throws(() => validatePolygons(Array(21).fill({ m: LOOK_DOWN_Z, poly: SQUARE })), /1 to 20 polygons/);
    assert.throws(() => validatePolygons([{ m: LOOK_DOWN_Z, poly: SQUARE.slice(0, 2) }]), /3 to 200 corners/);
    assert.throws(() => validatePolygons([{ m: [1, 2, 3], poly: SQUARE }]), /16 numbers/);
    assert.throws(() => validatePolygons([{ m: LOOK_DOWN_Z, poly: [[0, 0], [1, NaN], [1, 1]] }]), /corner/);
  });
});

describe('POST /api/projects/:id/clean with polygons', () => {
  let inst; let t;
  before(async () => { inst = await startInstance(); t = await teamProject(inst, 'Ulica'); });
  after(() => inst.close());
  const polygons = [{ m: LOOK_DOWN_Z, poly: SQUARE }];

  it('masters only', async () => {
    assert.equal((await t.jano.post(`/api/projects/${t.project.id}/clean`, { mode: 'remove', polygons, scanIds: [1] })).status, 403);
  });
  it('a box or polygons, not both and not neither; polygons are checked', async () => {
    const box = { center: O, size: [1, 1, 1], yaw: 0 };
    const post = (b) => t.master.post(`/api/projects/${t.project.id}/clean`, { mode: 'remove', scanIds: [1], ...b });
    assert.equal((await post({ box, polygons })).status, 400);
    assert.equal((await post({})).status, 400);
    const bad = await post({ polygons: [{ m: LOOK_DOWN_Z, poly: [] }] });
    assert.equal(bad.status, 400);
    assert.match(bad.data.error, /3 to 200 corners/);
  });
});
