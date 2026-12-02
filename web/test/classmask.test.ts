// Hidden point classes as the shader's bit mask (bit n = class n hidden).
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { classMask, scanClassMask } from '../src/viewer/display.ts';

it('one bit per hidden class; class 31 sets the sign bit; out-of-range codes ignored', () => {
  assert.equal(classMask([]), 0);
  assert.equal(classMask([2, 6]), (1 << 2) | (1 << 6));
  assert.equal(classMask([31]), 1 << 31);
  assert.equal(classMask([32, -1, 2.5]), 0);
});

it('a scan never classified (all class 0) is never hidden, even with "Never classified" unticked', () => {
  const unclassified = [{ name: 'rgb', min: [0, 0, 0], max: [255, 255, 255] }, { name: 'classification', min: [0], max: [0] }];
  const noAttr = [{ name: 'rgb', min: [0, 0, 0], max: [255, 255, 255] }];
  const classified = [{ name: 'classification', min: [0], max: [30] }];
  assert.equal(scanClassMask(unclassified, [0, 6]), 0);
  assert.equal(scanClassMask(noAttr, [0]), 0);
  assert.equal(scanClassMask(classified, [0, 6]), (1 << 0) | (1 << 6));
});

it('a scan is shaded only when it has all three normal attributes', async () => {
  const { hasNormals } = await import('../src/viewer/display.ts');
  const n = (name: string) => ({ name, min: [-1], max: [1] });
  assert.equal(hasNormals([n('NormalX'), n('NormalY'), n('NormalZ')]), true);
  assert.equal(hasNormals([n('NormalX'), n('NormalY')]), false);
  assert.equal(hasNormals([{ name: 'rgb', min: [0, 0, 0], max: [255, 255, 255] }]), false);
});
