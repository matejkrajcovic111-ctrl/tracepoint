// Linetypes and lineweights offered for layers (the DXF export writes the linetypes' patterns).

export const LINETYPES = ['CONTINUOUS', 'DASHED', 'HIDDEN', 'CENTER', 'DOT'];

/** AutoCAD lineweights in hundredths of a millimetre; -3 = default. */
export const LINEWEIGHTS = [-3, 0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];

export const lineweightLabel = (w: number, defaultText = 'Default') => (w === -3 ? defaultText : `${(w / 100).toFixed(2)} mm`);

/** Screen width (px) of a lineweight with lineweights shown: Default and 0 the usual 2 px, else mm at 96 dpi, 1…12. */
export function lineweightPx(w: number): number {
  if (w <= 0) return 2;
  return Math.min(12, Math.max(1, Math.round((w / 100) * (96 / 25.4))));
}
