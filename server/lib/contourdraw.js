// Contours put into the drawing: polylines at their height on the contour layers, index lines (every Nth interval)
// on their own (thicker) layer. Drawing them again replaces every earlier contour, in one undo step.

/** Is a contour at height z an index line (a multiple of `every` intervals)? Robust to float rounding. */
export function isIndex(z, interval, every) {
  const k = z / (every * interval);
  return Math.abs(k - Math.round(k)) < 1e-6;
}

/**
 * The change: rows (entity rows of the project, props as JSON) that are contours go; the new lines come.
 * layers: { basic, index } layer ids.
 */
export function contourChange(rows, lines, layers, interval, every) {
  const remove = rows.filter((r) => {
    try { return typeof JSON.parse(r.props)?.contour === 'number'; } catch { return false; }
  });
  const create = lines.map((l) => {
    const z = l.v[0][2], main = isIndex(z, interval, every);
    return { layerId: main ? layers.index : layers.basic, type: 'polyline', geometry: { v: l.v, closed: l.closed },
      props: { contour: z, ...(main ? { index: true } : {}) }, areaId: null };
  });
  return { create, remove };
}
