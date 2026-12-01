// The ground height under a spot, from a scan's ground surface (ground.bin), and whether Street View makes sense
// from up there: Google has pictures from the street, so far above it there is nothing to open (a black window).

export interface GroundGrid { x0: number; y0: number; cell: number; nx: number; ny: number; heights: Float32Array }

/** Above the surface by more than this, Street View is off (its pictures are taken about 2.5 m up). */
export const STREET_VIEW_MAX_HEIGHT = 25;

/** Ground height of the cell under (x, y), in the grid's own coordinates, or null outside it. */
export function groundZAt(g: GroundGrid, x: number, y: number): number | null {
  const i = Math.floor((x - g.x0) / g.cell), j = Math.floor((y - g.y0) / g.cell);
  if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) return null;
  const z = g.heights[j * g.nx + i];
  return Number.isFinite(z) ? z : null;
}

/** Height above the surface → may Street View open? Unknown heights do not block. */
export const streetViewAllowed = (height: number | null) => height === null || height <= STREET_VIEW_MAX_HEIGHT;
