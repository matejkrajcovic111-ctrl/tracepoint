import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_DISPLAY, normalizeDisplay, SKIES } from '../src/viewer/display.ts';
import { plainSky, skyColorAt, skyFor } from '../src/viewer/skies.ts';

describe('background setting (for picking out points, not for looks)', () => {
  it('offers theme, black, dark grey, mid grey, white and a dark gradient', () => {
    assert.deepEqual(SKIES, ['theme', 'black', 'darkgrey', 'grey', 'white', 'gradient']);
    assert.equal(DEFAULT_DISPLAY.sky, 'theme');
  });
  it('a removed photo-like sky (or anything unknown) falls back to the theme', () => {
    for (const old of ['day', 'overcast', 'dusk', 'night', 'mars']) assert.equal(normalizeDisplay({ sky: old }).sky, 'theme');
    assert.equal(normalizeDisplay({ sky: 'gradient' }).sky, 'gradient');
  });
  it('turns "theme" into black or white', () => {
    assert.equal(skyFor('theme', 'dark'), 'black');
    assert.equal(skyFor('theme', 'light'), 'white');
    assert.equal(skyFor('grey', 'light'), 'grey');
  });
});

describe('background colours (elevation -90° … 90°)', () => {
  it('plain tones are one colour everywhere (and need no picture)', () => {
    for (const s of ['black', 'darkgrey', 'grey', 'white'] as const) {
      assert.deepEqual(skyColorAt(s, -80), skyColorAt(s, 80));
      assert.equal(plainSky(s), true);
    }
    assert.deepEqual(skyColorAt('black', 45), [0, 0, 0]);
    assert.deepEqual(skyColorAt('white', -45), [255, 255, 255]);
    assert.ok(skyColorAt('darkgrey', 0)[0] < skyColorAt('grey', 0)[0]);
  });
  it('the gradient is dark, lighter and bluer overhead than below, and changes gently', () => {
    assert.equal(plainSky('gradient'), false);
    const top = skyColorAt('gradient', 90), bottom = skyColorAt('gradient', -90);
    assert.ok(top[2] > bottom[2] && top[0] + top[1] + top[2] > bottom[0] + bottom[1] + bottom[2]);
    assert.ok(Math.max(...top) < 110, 'stays dark: the points must stand out');
    const a = skyColorAt('gradient', 10), b = skyColorAt('gradient', 11);
    assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 4));
  });
});
