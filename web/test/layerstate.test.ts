import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLayerState } from '../src/cad/layerstate.ts';

const layers = [{ id: 1, name: '0' }, { id: 2, name: 'obrubník' }];

describe('per-user layer state', () => {
  it('drops unknown layers and falls back to layer 0 as current', () => {
    assert.deepEqual(normalizeLayerState({ current: 99, off: [1, 99] }, layers), { current: 1, off: [1], locked: [] });
  });

  it('keeps a valid state', () => {
    assert.deepEqual(normalizeLayerState({ current: 2, off: [], locked: [2] }, layers), { current: 2, off: [], locked: [2] });
  });

  it('survives garbage', () => {
    assert.deepEqual(normalizeLayerState('x', layers), { current: 1, off: [], locked: [] });
    assert.deepEqual(normalizeLayerState({ current: '2', off: 'a', locked: [2, 2, 'q'] }, layers), { current: 1, off: [], locked: [2] });
  });
});
