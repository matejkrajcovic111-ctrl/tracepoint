import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CLASSES, classPalette } from '../src/viewer/classes.ts';
import { DEFAULT_DISPLAY, normalizeDisplay } from '../src/viewer/display.ts';

describe('point classes in the viewer', () => {
  it('has the same codes as the server (LAS 1.2: 0-31) with a colour each', () => {
    const codes = CLASSES.map((c) => c.code);
    assert.deepEqual(codes, [0, 1, 2, 3, 4, 5, 6, 9, 11, 14, 24, 25, 26, 27, 28, 29, 30]);
    assert.ok(CLASSES.every((c) => c.code <= 31 && /^#[0-9a-f]{6}$/.test(c.color)));
  });

  it('palette: every class coloured and shown, hidden classes with alpha 0 (the shader then drops the point)', () => {
    const p = classPalette([3, 4]);
    assert.deepEqual(p[2], [CLASSES[2].rgb[0], CLASSES[2].rgb[1], CLASSES[2].rgb[2], 1]);
    assert.equal(p[3][3], 0);
    assert.equal(p[4][3], 0);
    assert.equal(p.DEFAULT[3], 1);
  });

  it('remembers hidden classes per person, only real codes', () => {
    assert.deepEqual(DEFAULT_DISPLAY.hiddenClasses, []);
    assert.deepEqual(normalizeDisplay({ hiddenClasses: [2, 99, 'x', 5, 2] }).hiddenClasses, [2, 5]);
    assert.deepEqual(normalizeDisplay({}).hiddenClasses, []);
  });
});
