// Hidden point classes as the shader's bit mask (bit n = class n hidden).
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { classMask } from '../src/viewer/classes.ts';

it('one bit per hidden class; class 31 sets the sign bit; out-of-range codes ignored', () => {
  assert.equal(classMask([]), 0);
  assert.equal(classMask([2, 6]), (1 << 2) | (1 << 6));
  assert.equal(classMask([31]), 1 << 31);
  assert.equal(classMask([32, -1, 2.5]), 0);
});
