import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pickNearest, type PickSource } from '../src/viewer/pick.ts';

// Column-major 4x4 matrices, like three.js Matrix4.elements.
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** Orthographic-like clip matrix: x,y pass through, w = 1 + z (so larger z = farther, smaller after divide). */
const depthW = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1];

const src = (positions: number[], matrix = identity, id = 1): PickSource => ({ id, positions: new Float32Array(positions), matrix });

describe('pickNearest', () => {
  it('finds the point under the cursor', () => {
    const hit = pickNearest([src([0.5, 0.5, 0, -0.2, 0.1, 0])], [-0.2, 0.1], [0.01, 0.01]);
    assert.deepEqual(hit && { id: hit.source.id, index: hit.index }, { id: 1, index: 1 });
  });

  it('returns null when nothing is within the tolerance', () => {
    assert.equal(pickNearest([src([0.5, 0.5, 0])], [0, 0], [0.01, 0.01]), null);
  });

  it('prefers the point nearest to the camera among those under the cursor', () => {
    // Same screen position after the perspective divide is (x / w); put two points on the cursor at depths 1 and 4.
    const far = [4 * 0.3, 4 * 0.3, 3];   // w = 4 → ndc 0.3, 0.3
    const near = [1 * 0.3, 1 * 0.3, 0];  // w = 1 → ndc 0.3, 0.3
    const hit = pickNearest([src([...far, ...near], depthW)], [0.3, 0.3], [0.01, 0.01]);
    assert.equal(hit?.index, 1);
  });

  it('ignores points behind the camera', () => {
    const behind = [0.3 * -2, 0.3 * -2, -3]; // w = -2
    assert.equal(pickNearest([src(behind, depthW)], [0.3, 0.3], [0.01, 0.01]), null);
  });

  it('searches every source and reports which one hit', () => {
    const hit = pickNearest([src([0.9, 0.9, 0], identity, 7), src([0, 0, 0], identity, 8)], [0, 0], [0.01, 0.01]);
    assert.equal(hit?.source.id, 8);
  });

  it('skips points hidden by the clip box', () => {
    // Two points on the cursor, near (w = 1) and far (w = 4); a clip box that holds only the far one
    // (box space = point shifted so the far point sits at the box centre).
    const far = [4 * 0.3, 4 * 0.3, 3], near = [0.3, 0.3, 0];
    const clipFar = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -1.2, -1.2, -3, 1]; // translate far point to the origin
    const s = { ...src([...far, ...near], depthW), clip: clipFar };
    assert.equal(pickNearest([s], [0.3, 0.3], [0.01, 0.01])?.index, 0);
    assert.equal(pickNearest([src([...far, ...near], depthW)], [0.3, 0.3], [0.01, 0.01])?.index, 1);
  });

  it('uses the matrix (node offset) when projecting', () => {
    const shifted = [...identity.slice(0, 12), 0.5, 0, 0, 1]; // translate x by 0.5
    const hit = pickNearest([src([0, 0, 0], shifted)], [0.5, 0], [0.01, 0.01]);
    assert.equal(hit?.index, 0);
  });
});

describe('pickNearest: the point under the cross', () => {
  // depthW: w = 1 + z, ndc = x / w. A point at ndc (u, v) and depth w: [u * w, v * w, w - 1].
  const at = (u: number, v: number, w: number) => [u * w, v * w, w - 1];

  it('the point at the cross beats a slightly nearer one at the edge of the window', () => {
    const hit = pickNearest([src([...at(0.3, 0.3, 10.1), ...at(0.309, 0.3, 10)], depthW)], [0.3, 0.3], [0.01, 0.01]);
    assert.equal(hit?.index, 0);
  });

  it('a clearly nearer point still covers one farther back, even off the cross', () => {
    const hit = pickNearest([src([...at(0.3, 0.3, 20), ...at(0.309, 0.3, 10)], depthW)], [0.3, 0.3], [0.01, 0.01]);
    assert.equal(hit?.index, 1);
  });

  it('points of hidden classes are never picked', () => {
    const s = { ...src([...at(0.3, 0.3, 2), ...at(0.3, 0.3, 5)], depthW), classes: new Uint8Array([2, 6]), classHide: 1 << 2 };
    assert.equal(pickNearest([s], [0.3, 0.3], [0.01, 0.01])?.index, 1);
    assert.equal(pickNearest([{ ...s, classHide: 0 }], [0.3, 0.3], [0.01, 0.01])?.index, 0);
  });
});

