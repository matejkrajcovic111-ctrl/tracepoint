// Point classes (the same codes as server/lib/classes.js): name key, colour, and the palette potree-core's
// classification mode reads (alpha 0 hides the class).

export interface PointClass { code: number; key: string; color: string; rgb: [number, number, number] }

const hex = (c: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255) as [number, number, number];
const cls = (code: number, key: string, color: string): PointClass => ({ code, key, color, rgb: hex(color) });

export const CLASSES: readonly PointClass[] = Object.freeze([
  cls(0, 'never', '#9ca3af'),
  cls(1, 'unassigned', '#d1d5db'),
  cls(2, 'ground', '#a16207'),
  cls(3, 'lowVegetation', '#86efac'),
  cls(4, 'mediumVegetation', '#22c55e'),
  cls(5, 'highVegetation', '#15803d'),
  cls(6, 'building', '#ef4444'),
  cls(9, 'water', '#3b82f6'),
  cls(11, 'road', '#52525b'),
  cls(14, 'wire', '#facc15'),
  cls(24, 'pole', '#f97316'),
  cls(25, 'vehicle', '#a855f7'),
  cls(26, 'roadMarking', '#f8fafc'),
  cls(27, 'fence', '#b45309'),
  cls(28, 'bollard', '#ec4899'),
  cls(29, 'trashCan', '#14b8a6'),
  cls(30, 'pedestrian', '#e11d48'),
]);

export const CLASS_CODES = CLASSES.map((c) => c.code);

/** The hidden classes as the point shader's bit mask (shaderfix.ts tpClassHide: bit n = class n hidden). */
export function classMask(hidden: readonly number[]): number {
  let m = 0;
  for (const c of hidden) if (Number.isInteger(c) && c >= 0 && c <= 31) m |= 1 << c;
  return m;
}

/** { code: [r, g, b, a] (0-1), DEFAULT } for potree-core (it wants Vector4s; the caller converts). */
export function classPalette(hidden: readonly number[]): Record<string | number, [number, number, number, number]> {
  const out: Record<string | number, [number, number, number, number]> = { DEFAULT: [0.6, 0.6, 0.6, 1] };
  for (const c of CLASSES) out[c.code] = [...c.rgb, hidden.includes(c.code) ? 0 : 1];
  return out;
}
