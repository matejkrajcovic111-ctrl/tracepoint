// Where contours go: the project layers VRSTEVNICE (every line) and VRSTEVNICE_HLAVNE (every 5th, thicker and
// labelled with its height in the DXF), made on first use. Only type imports (node --test).
import type { Layer } from '../api';

export const CONTOUR_LAYERS = {
  basic: { name: 'VRSTEVNICE', color: 34, linetype: 'CONTINUOUS', lineweight: 13 },
  index: { name: 'VRSTEVNICE_HLAVNE', color: 34, linetype: 'CONTINUOUS', lineweight: 35 },
} as const;

type Choice = { use: number } | { create: (typeof CONTOUR_LAYERS)[keyof typeof CONTOUR_LAYERS] };

export function contourLayerChoice(layers: readonly Layer[]): { basic: Choice; index: Choice } {
  const pick = (k: keyof typeof CONTOUR_LAYERS): Choice => {
    const l = layers.find((x) => x.ownerId == null && x.name.toUpperCase() === CONTOUR_LAYERS[k].name);
    return l ? { use: l.id } : { create: CONTOUR_LAYERS[k] };
  };
  return { basic: pick('basic'), index: pick('index') };
}

/** Is a contour at height z an index line (a multiple of 5 intervals)? */
export function isIndex(z: number, interval: number): boolean {
  const k = z / (5 * interval);
  return Math.abs(k - Math.round(k)) < 1e-6;
}
