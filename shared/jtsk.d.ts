/** Is this extent (min, max: x, y, …) positive S-JTSK? */
export function isPositiveJtsk(min: number[], max: number[]): boolean;
/** A point turned (x, y negated; z and anything after it unchanged). */
export function flipXY(p: number[]): number[];
/** An extent turned: the new min is the old max negated. */
export function flipExtent(min: number[], max: number[]): { min: number[]; max: number[] };
