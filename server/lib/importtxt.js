// Reads points from a TXT/CSV list for import: "number Y X Z code" (default) or "number X Y Z code", separated by
// spaces, tabs, commas or semicolons (found by itself); a decimal comma is fine when commas do not separate.
// Positive Y and X are S-JTSK as surveyors write them and are stored negative (x = -Y, y = -X); negative values are
// taken as they are. Z and the code may be missing (Z = 0). A first line that is not a point is a header.

const SEPARATORS = { tab: /\t/, semicolon: /;/, comma: /,/, space: /\s+/ };

function detect(lines) {
  const sample = lines.slice(0, 20).join('\n');
  if (sample.includes('\t')) return 'tab';
  if (sample.includes(';')) return 'semicolon';
  // Commas separate when lines have several of them (a decimal comma gives at most one per number with spaces).
  if (lines.slice(0, 20).some((l) => (l.match(/,/g) ?? []).length >= 2 && !/\s/.test(l.trim()))) return 'comma';
  return 'space';
}

/**
 * @param {string} text
 * @param {{ order?: 'nyxzc' | 'nxyzc' }} [opts]
 * @returns {{ points: { line: number, number: number | null, p: number[], code: string }[],
 *   errors: { line: number, text: string }[], separator: string, header: boolean }}
 */
export function readTxtPoints(text, { order = 'nyxzc' } = {}) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const separator = detect(lines.filter((l) => l.trim()));
  const decimalComma = separator !== 'comma';
  const num = (s) => {
    const t = (s ?? '').trim();
    const v = decimalComma ? t.replace(',', '.') : t;
    return /^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(v) ? Number(v) : NaN;
  };
  const points = [];
  const errors = [];
  let header = false;
  let seenData = false;
  lines.forEach((raw, i) => {
    const l = raw.trim();
    if (!l) return;
    const f = l.split(SEPARATORS[separator]).map((x) => x.trim());
    if (separator === 'space' && f[0] === '') f.shift();
    const a = num(f[1]), b = num(f[2]);
    const zText = f[3];
    const z = zText === undefined || zText === '' ? 0 : num(zText);
    if (f.length < 3 || !Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(z)) {
      if (!seenData && !header && points.length === 0 && errors.length === 0) { header = true; return; }
      errors.push({ line: i + 1, text: raw.slice(0, 120) });
      return;
    }
    seenData = true;
    // JTSK Y and X (positive as written) → stored x, y (negative).
    const [jy, jx] = order === 'nxyzc' ? [b, a] : [a, b];
    const x = jy > 0 ? -jy : jy, y = jx > 0 ? -jx : jx;
    const name = f[0];
    const number = /^\d{1,9}$/.test(name) ? Number(name) : null;
    const code = (f[4] ?? '').split(/\s+/)[0] ?? '';
    points.push({ line: i + 1, number, p: [x, y, z], code });
  });
  return { points, errors, separator, header };
}
