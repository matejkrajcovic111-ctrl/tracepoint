import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Layer } from '../src/api.ts';
import { measureLayerChoice } from '../src/cad/measurelayer.ts';

const L = (id: number, name: string, ownerId: number | null = null): Layer => ({
  id, projectId: 1, ownerId, ownerName: null, name, color: 30, trueColor: null, linetype: 'CONTINUOUS', lineweight: -3,
  description: '', count: 0,
});

describe('which layer a measurement goes on: the user\'s own personal MERANIE (temporary distance checks)', () => {
  it('the own personal MERANIE (any letter case), never the project one or someone else\'s', () => {
    assert.deepEqual(measureLayerChoice([L(1, '0'), L(3, 'MERANIE'), L(2, 'meranie', 9), L(4, 'Meranie', 5)], 5), { use: 4 });
  });
  it('none yet: a personal one is made (for masters too)', () => {
    assert.deepEqual(measureLayerChoice([L(1, '0'), L(3, 'MERANIE'), L(2, 'MERANIE', 9)], 5),
      { create: { name: 'MERANIE', color: 30, linetype: 'CONTINUOUS', personal: true } });
  });
});
