import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CONTOUR_LAYERS, contourLayerChoice } from '../src/cad/contourlayers.ts';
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

