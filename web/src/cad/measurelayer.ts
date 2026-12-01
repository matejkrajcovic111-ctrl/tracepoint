// Where a measurement (DI) is saved: the user's own personal layer MERANIE (owner: measurements are temporary
// distance checks; personal layers are seen by their owner and the masters). Only type imports (node --test).
import type { Layer } from '../api';

export const MEASURE_LAYER = { name: 'MERANIE', color: 30, linetype: 'CONTINUOUS' } as const;

/** The user's own personal MERANIE layer (any letter case), or the one to create. */
export function measureLayerChoice(layers: readonly Layer[], userId: number):
  { use: number } | { create: { name: 'MERANIE'; color: 30; linetype: 'CONTINUOUS'; personal: true } } {
  const own = layers.find((l) => l.ownerId === userId && l.name.toUpperCase() === MEASURE_LAYER.name);
  return own ? { use: own.id } : { create: { ...MEASURE_LAYER, personal: true } };
}
