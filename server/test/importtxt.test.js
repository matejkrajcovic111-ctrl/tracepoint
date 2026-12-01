// Reading points from a TXT/CSV list (step 3 import).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readTxtPoints } from '../lib/importtxt.js';

describe('TXT import: reading points', () => {
  it('number Y X Z code with positive S-JTSK values is stored negative (x = -Y, y = -X)', () => {
    const r = readTxtPoints('1 487300.556 1212548.976 266.002 618\r\n2 487301.000 1212549.000 266.100\r\n');
    assert.equal(r.separator, 'space');
    assert.deepEqual(r.points, [
      { line: 1, number: 1, p: [-487300.556, -1212548.976, 266.002], code: '618' },
      { line: 2, number: 2, p: [-487301, -1212549, 266.1], code: '' },
    ]);
    assert.deepEqual(r.errors, []);
  });

  it('number X Y Z code: the other order', () => {
    const r = readTxtPoints('5\t1212548.976\t487300.556\t266.002\t527', { order: 'nxyzc' });
    assert.equal(r.separator, 'tab');
    assert.deepEqual(r.points[0].p, [-487300.556, -1212548.976, 266.002]);
  });

  it('negative values are taken as they are', () => {
    assert.deepEqual(readTxtPoints('7 -487300.556 -1212548.976 266.002').points[0].p, [-487300.556, -1212548.976, 266.002]);
  });

  it('semicolons with a decimal comma; commas with a decimal point', () => {
    assert.deepEqual(readTxtPoints('1;487300,5;1212548,25;266,75;618').points[0], { line: 1, number: 1, p: [-487300.5, -1212548.25, 266.75], code: '618' });
    const c = readTxtPoints('1,487300.5,1212548.25,266.75,618');
    assert.equal(c.separator, 'comma');
    assert.deepEqual(c.points[0].p, [-487300.5, -1212548.25, 266.75]);
  });

  it('no Z: height 0 (the import can lift it); a name that is not a whole number gets no number', () => {
    const r = readTxtPoints('P12 487300 1212548\n13 487300 1212548 266 a b');
    assert.deepEqual(r.points[0], { line: 1, number: null, p: [-487300, -1212548, 0], code: '' });
    assert.equal(r.points[1].code, 'a', 'one-word code: the rest of the line is ignored');
  });

  it('skips empty lines, a header line and lists bad lines', () => {
    const r = readTxtPoints('cislo Y X Z kod\n\n1 487300 1212548 266\n2 abc 1212548 266\n3 487300\n');
    assert.equal(r.points.length, 1);
    assert.deepEqual(r.errors.map((e) => e.line), [4, 5]);
    assert.equal(r.header, true);
  });
});
