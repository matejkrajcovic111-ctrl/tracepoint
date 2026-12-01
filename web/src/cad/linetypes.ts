// Linetypes and lineweights offered for layers (the DXF export writes the linetypes' patterns).

export const LINETYPES = ['CONTINUOUS', 'DASHED', 'HIDDEN', 'CENTER', 'DOT'];

/** AutoCAD lineweights in hundredths of a millimetre; -3 = default. */
export const LINEWEIGHTS = [-3, 0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];

export const lineweightLabel = (w: number, defaultText = 'Default') => (w === -3 ? defaultText : `${(w / 100).toFixed(2)} mm`);
