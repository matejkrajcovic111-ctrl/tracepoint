// How drawn points look: shape (ball, cross, ring), colour (the layer's, or one colour for all) and size in pixels.
// A personal setting (Display panel). Import-free (tested with node --test).

export type PointShape = 'ball' | 'cross' | 'ring';
export interface PointStyle { shape: PointShape; color: string | null; size: number }

export const POINT_SHAPES: readonly PointShape[] = ['ball', 'cross', 'ring'];
export const POINT_SIZE = { min: 4, max: 24, step: 1 };
export const DEFAULT_POINT_STYLE: PointStyle = { shape: 'ball', color: null, size: 10 };

export function normalizePointStyle(v: unknown): PointStyle {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const shape = POINT_SHAPES.includes(o.shape as PointShape) ? (o.shape as PointShape) : DEFAULT_POINT_STYLE.shape;
  const color = typeof o.color === 'string' && /^#[0-9a-f]{6}$/i.test(o.color) ? o.color.toLowerCase() : null;
  const n = typeof o.size === 'number' && Number.isFinite(o.size) ? Math.round(o.size) : DEFAULT_POINT_STYLE.size;
  return { shape, color, size: Math.min(POINT_SIZE.max, Math.max(POINT_SIZE.min, n)) };
}
