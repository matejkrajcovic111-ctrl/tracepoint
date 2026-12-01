import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterSymbols, SYMBOLS } from '../src/symbolkey.ts';

describe('symbol key (MMap legenda.dat)', () => {
  it('has the codes with their names as in MMap, nothing unnamed, in numeric order', () => {
    assert.deepEqual(SYMBOLS.find((s) => s.code === '313'), { code: '313', name: 'jednotlivý strom' });
    assert.deepEqual(SYMBOLS.find((s) => s.code === '527'), { code: '527', name: 'dopravná značka' });
    assert.ok(!SYMBOLS.some((s) => s.name === '-' || !s.name));
    for (let i = 1; i < SYMBOLS.length; i++) assert.ok(Number(SYMBOLS[i - 1].code) < Number(SYMBOLS[i].code));
  });
  it('filters by the start of the code or any part of the name, ignoring accents and case', () => {
    assert.ok(filterSymbols(SYMBOLS, '52').some((s) => s.code === '527'));
    assert.ok(!filterSymbols(SYMBOLS, '52').some((s) => s.code === '152'));
    assert.ok(filterSymbols(SYMBOLS, 'stl').some((s) => s.name === 'stĺp, stožiar'));
    assert.ok(filterSymbols(SYMBOLS, 'ZNAČKA').some((s) => s.code === '527'));
    assert.equal(filterSymbols(SYMBOLS, '  ').length, SYMBOLS.length);
  });
});
