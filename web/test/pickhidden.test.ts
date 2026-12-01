import { it } from 'node:test';
import assert from 'node:assert/strict';
import { pickNearest } from '../src/viewer/pick.ts';

// Camera looking down -Z (column-major): two points on the cursor ray, at depth 1 and 2.
const LOOK = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0];
const positions = [0, 0, -1, 0, 0, -2];

it('picking skips points a pending deletion hides', () => {
  assert.equal(pickNearest([{ id: 0, positions, matrix: LOOK }], [0, 0], [0.01, 0.01])?.index, 0);
  const hit = pickNearest([{ id: 0, positions, matrix: LOOK, hidden: (i) => i === 0 }], [0, 0], [0.01, 0.01]);
  assert.equal(hit?.index, 1);
  assert.equal(pickNearest([{ id: 0, positions, matrix: LOOK, hidden: () => true }], [0, 0], [0.01, 0.01]), null);
});
