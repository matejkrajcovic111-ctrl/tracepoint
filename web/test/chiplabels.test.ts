// The status-bar switches: AutoCAD codes in the classic interface and in English; Slovak short names in the simpler
// Slovak interface (the code stays in the hover text).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chipLabel } from '../src/cad/chiplabels.ts';

describe('status-bar switch names', () => {
  it('classic or English: the AutoCAD codes', () => {
    assert.equal(chipLabel('end', true, 'sk'), 'END');
    assert.equal(chipLabel('nea', false, 'en'), 'NEA');
    assert.equal(chipLabel('qlock', false, 'en'), 'Q-LOCK');
    assert.equal(chipLabel('lwt', true, 'sk'), 'LWT');
  });
  it('simpler Slovak: Slovak short names for every switch', () => {
    const all = ['pnt', 'end', 'mid', 'cen', 'nea', 'per', 'int', 'qlock', 'f8', 'lwt'] as const;
    const names = all.map((k) => chipLabel(k, false, 'sk'));
    assert.deepEqual(names, ['BOD', 'KON', 'STRED', 'KRUŽ', 'BLÍZ', 'KOLM', 'PRIES', 'Q-ZÁMOK', 'ORTO', 'HRÚBKA']);
  });
});
