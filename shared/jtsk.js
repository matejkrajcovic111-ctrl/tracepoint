// S-JTSK (EPSG:5514) as tracepoint keeps it: negative x (= -Y) and y (= -X), as the scanners and EPSG:5514 give
// them. Surveyors also write Y and X positive; data in that form is turned negative wherever it comes in (scans,
// photos, TXT), so every project uses one convention. Turning both signs is a 180° turn about Z (not a mirror).

/** Positive S-JTSK as written by surveyors: x (Y) and y (X) inside the ranges the grid covers (CZ and SK). */
const X_RANGE = [200000, 1000000];
const Y_RANGE = [850000, 1400000];

/** Is this extent (min, max: x, y, …) positive S-JTSK? */
export function isPositiveJtsk(min, max) {
  return min[0] >= X_RANGE[0] && max[0] <= X_RANGE[1] && min[1] >= Y_RANGE[0] && max[1] <= Y_RANGE[1];
}

/** A point turned (x, y negated; z and anything after it unchanged). */
export const flipXY = (p) => [-p[0], -p[1], ...p.slice(2)];

/** An extent turned: the new min is the old max negated. */
export function flipExtent(min, max) {
  return { min: [-max[0], -max[1], ...min.slice(2)], max: [-min[0], -min[1], ...max.slice(2)] };
}
