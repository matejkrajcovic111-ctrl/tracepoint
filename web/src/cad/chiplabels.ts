// Names on the status-bar switches. The classic interface and English show the AutoCAD codes; the simpler Slovak
// interface shows Slovak short names (the hover text keeps the code). No imports (tested with node --test).

export type ChipKind = 'pnt' | 'end' | 'mid' | 'cen' | 'nea' | 'per' | 'int' | 'qlock' | 'f8' | 'lwt';

const CODES: Record<ChipKind, string> = {
  pnt: 'PNT', end: 'END', mid: 'MID', cen: 'CEN', nea: 'NEA', per: 'PER', int: 'INT', qlock: 'Q-LOCK', f8: 'F8', lwt: 'LWT',
};
const SK: Record<ChipKind, string> = {
  pnt: 'BOD', end: 'KON', mid: 'STRED', cen: 'KRUŽ', nea: 'BLÍZ', per: 'KOLM', int: 'PRIES', qlock: 'Q-ZÁMOK', f8: 'ORTO', lwt: 'HRÚBKA',
};

export function chipLabel(kind: ChipKind, classic: boolean, lang: string): string {
  return !classic && lang === 'sk' ? SK[kind] : CODES[kind];
}

/** The AutoCAD code, for the hover text when the switch shows the Slovak name. */
export function chipCode(kind: ChipKind): string { return CODES[kind]; }
