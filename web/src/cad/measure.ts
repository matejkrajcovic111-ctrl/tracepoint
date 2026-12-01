// The measurement box at the cursor while drawing: map (2D) length, 3D length, height difference and slope of the
// segment from the last point to the cursor. Each value can be switched off. Import-free (tested with node --test).

type V3 = [number, number, number];
export interface MeasureParts { d: boolean; s: boolean; dh: boolean; slope: boolean }
export const ALL_MEASURES: MeasureParts = { d: true, s: true, dh: true, slope: true };

export function measure(a: V3, b: V3) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dh = b[2] - a[2];
  const d = Math.hypot(dx, dy);
  return { d, s: Math.hypot(d, dh), dh, slope: d > 1e-9 ? (dh / d) * 100 : null };
}

/** Round half up on the decimal value; a real minus sign for negative values. */
function fixed(v: number, places: number, plus = false) {
  const k = 10 ** places;
  const r = Math.round(Number((Math.abs(v) * k).toPrecision(15))) / k;
  const sign = v < 0 && r !== 0 ? '−' : plus ? '+' : '';
  return sign + r.toFixed(places);
}

/** The lines of the box, for the switched-on values. */
export function measureLines(a: V3, b: V3, show: MeasureParts, words: { slope: string }): string[] {
  const m = measure(a, b);
  const out: string[] = [];
  if (show.d) out.push(`d  ${fixed(m.d, 3)} m`);
  if (show.s) out.push(`s  ${fixed(m.s, 3)} m`);
  if (show.dh) out.push(`Δh  ${fixed(m.dh, 3, true)} m`);
  if (show.slope) out.push(`${words.slope}  ${m.slope === null ? '–' : `${fixed(m.slope, 1)} %`}`);
  return out;
}

/**
 * The command line's answer while measuring (DI): the last segment's map length, 3D length, height difference and
 * slope; from the second segment on also the totals along the clicked path.
 */
export function distanceReport(points: V3[], words: { slope: string; total: string }): string {
  if (points.length < 2) return '';
  const a = points[points.length - 2], b = points[points.length - 1];
  const m = measure(a, b);
  const parts = [`d ${fixed(m.d, 3)} m`, `s ${fixed(m.s, 3)} m`, `Δh ${fixed(m.dh, 3, true)} m`,
    `${words.slope} ${m.slope === null ? '–' : `${fixed(m.slope, 1)} %`}`];
  if (points.length > 2) {
    let d = 0, s = 0;
    for (let i = 1; i < points.length; i++) { const k = measure(points[i - 1], points[i]); d += k.d; s += k.s; }
    parts.push(`${words.total} d ${fixed(d, 3)} m · s ${fixed(s, 3)} m`);
  }
  return parts.join(' · ');
}

/**
 * The numbers drawn on a measured path (DI): at the middle of each stretch the values ticked in the CAD settings
 * (as in the box at the cursor); from two stretches on, the 2D / 3D totals (as ticked) at the last point.
 */
export function measureLabels(points: V3[], show: MeasureParts, words: { slope: string; total: string }): { p: V3; text: string }[] {
  const out: { p: V3; text: string }[] = [];
  let d = 0, s = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const m = measure(a, b);
    d += m.d; s += m.s;
    const lines = measureLines(a, b, show, words);
    if (lines.length) out.push({ p: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], text: lines.join('\n') });
  }
  if (points.length > 2) {
    const totals = [...(show.d ? [`${words.total} d  ${fixed(d, 3)} m`] : []), ...(show.s ? [`${words.total} s  ${fixed(s, 3)} m`] : [])];
    if (totals.length) out.push({ p: points[points.length - 1], text: totals.join('\n') });
  }
  return out;
}
