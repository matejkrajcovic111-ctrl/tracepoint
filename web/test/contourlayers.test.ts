import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CONTOUR_LAYERS, contourLayerChoice, isIndex } from '../src/cad/contourlayers.ts';
import type { Layer } from '../src/api.ts';

const layer = (id: number, name: string, ownerId: number | null = null) => ({ id, name, ownerId }) as Layer;

describe('contour layers', () => {
  it('uses the project layers VRSTEVNICE and VRSTEVNICE_HLAVNE (any letter case), creates the missing ones', () => {
    const r = contourLayerChoice([layer(4, 'vrstevnice'), layer(9, 'VRSTEVNICE_HLAVNE', 3)]);
    assert.deepEqual(r.basic, { use: 4 });
    assert.deepEqual(r.index, { create: CONTOUR_LAYERS.index }, 'a personal layer of the same name is not the project one');
    assert.equal(CONTOUR_LAYERS.index.lineweight > CONTOUR_LAYERS.basic.lineweight, true);
  });
});

describe('index contours', () => {
  it('every 5th interval by height (so they line up between runs), robust to float rounding', () => {
    assert.equal(isIndex(250, 0.5), true);
    assert.equal(isIndex(252.5, 0.5), true);
    assert.equal(isIndex(250.5, 0.5), false);
    assert.equal(isIndex(0.1 * 3 * 7, 0.1), false);
    assert.equal(isIndex(1.5, 0.1 * 3), true);
  });
});
