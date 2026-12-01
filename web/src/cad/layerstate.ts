// Per-user layer state of a project (current layer, layers switched off, locked layers), saved in the user's
// settings as `layers-<projectId>`. Import-free (tested with node --test).

export interface LayerState { current: number; off: number[]; locked: number[] }

export function normalizeLayerState(raw: unknown, layers: { id: number; name: string }[]): LayerState {
  const ids = new Set(layers.map((l) => l.id));
  const zero = layers.find((l) => l.name === '0')?.id ?? layers[0]?.id ?? 0;
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is number => typeof x === 'number' && ids.has(x)))] : []);
  const current = typeof r.current === 'number' && ids.has(r.current) ? r.current : zero;
  return { current, off: list(r.off), locked: list(r.locked) };
}
