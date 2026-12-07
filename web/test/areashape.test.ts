// Editing work areas in the browser: corners shared with neighbours move, appear and go together.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { collapse, deleteCorner, heightsByCorner, insertCorner, linkedCorners, moveCorner, translate, type P2 } from '../src/areas/shape.ts';

// North 0…10 and South 10…20 share the border x = 10 (corners 1, 2 of North = corners 0, 3 of South).
const N: P2[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
const S: P2[] = [[10, 0], [20, 0], [20, 10], [10, 10]];
const shapes = () => new Map<number, P2[]>([[1, N], [2, S]]);

describe('area shapes', () => {
  it('a corner is linked to other areas’ corners within 1 mm, not farther', () => {
    assert.deepEqual(linkedCorners(shapes(), 1, 1), [{ id: 1, index: 1 }, { id: 2, index: 0 }]);
    const m = new Map<number, P2[]>([[1, N], [2, [[10.002, 0], [20, 0], [20, 10]]]]);
    assert.deepEqual(linkedCorners(m, 1, 1), [{ id: 1, index: 1 }]);
  });
  it('moving a shared corner changes both areas; only changed areas come back', () => {
    const out = moveCorner(shapes(), 1, 1, [12, 0]);
    assert.deepEqual(out.get(1), [[0, 0], [12, 0], [10, 10], [0, 10]]);
    assert.deepEqual(out.get(2), [[12, 0], [20, 0], [20, 10], [10, 10]]);
    assert.equal(moveCorner(shapes(), 1, 0, [-1, 0]).size, 1);
  });
  it('a corner inserted into a shared edge goes into both areas', () => {
    const out = insertCorner(shapes(), 1, 1, [10, 5]);
    assert.deepEqual(out.get(1), [[0, 0], [10, 0], [10, 5], [10, 10], [0, 10]]);
    assert.deepEqual(out.get(2), [[10, 0], [20, 0], [20, 10], [10, 10], [10, 5]]);
    assert.equal(insertCorner(shapes(), 1, 3, [0, 5]).size, 1); // the outer edge: North only
  });
  it('deleting a shared corner removes it from both; none may keep fewer than 3', () => {
    const five = new Map<number, P2[]>([[1, [[0, 0], [10, 0], [10, 5], [10, 10], [0, 10]]], [2, [[10, 0], [20, 0], [20, 10], [10, 10], [10, 5]]]]);
    const out = deleteCorner(five, 1, 2)!;
    assert.deepEqual(out.get(1), N);
    assert.deepEqual(out.get(2), S);
    const tri = new Map<number, P2[]>([[1, [[0, 0], [1, 0], [0, 1]]]]);
    assert.equal(deleteCorner(tri, 1, 0), null);
  });
  it('translate moves every corner', () => {
    assert.deepEqual(translate(N, [1, -2]), [[1, -2], [11, -2], [11, 8], [1, 8]]);
  });
  it('a corner moved onto its neighbouring corner merges with it, and the editor is told', () => {
    const sq: P2[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    const r = collapse(moveCorner(new Map([[1, sq]]), 1, 1, [10, 10]));
    assert.deepEqual(r.shapes.get(1), [[0, 0], [10, 10], [0, 10]]);
    assert.equal(r.merged, 1);
    assert.equal(r.tooFew, false);
    const tri: P2[] = [[0, 0], [10, 0], [0, 10]];
    assert.equal(collapse(moveCorner(new Map([[1, tri]]), 1, 1, [0, 10])).tooFew, true);
    assert.equal(collapse(moveCorner(new Map([[1, sq]]), 1, 1, [12, 1])).merged, 0);
  });
  it('preview heights follow the corners, not their index, after a corner is inserted', () => {
    const stored: P2[] = [[10, 0], [20, 0], [20, 10], [10, 10]];
    const z = [1, 2, 3, 4];
    const withNew: P2[] = [[10, 0], [20, 0], [20, 10], [10, 10], [10, 5]];
    assert.deepEqual(heightsByCorner(withNew, stored, z, 9), [1, 2, 3, 4, 9]);
    const inFront: P2[] = [[10, 5], [10, 0], [20, 0], [20, 10], [10, 10]];
    assert.deepEqual(heightsByCorner(inFront, stored, z, 9), [9, 1, 2, 3, 4]);
  });
});
