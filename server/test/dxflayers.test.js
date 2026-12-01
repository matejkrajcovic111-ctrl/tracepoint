import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fs from 'node:fs';
import { readDxfLayers } from '../lib/dxflayers.js';

const fixture = (n) => fs.readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');

describe('DXF layer table', () => {
  it('reads an R12 layer table with CRLF line ends', () => {
    assert.deepEqual(readDxfLayers(fixture('layers-r12.dxf')), [
      { name: '0', color: 7, trueColor: null, linetype: 'CONTINUOUS', lineweight: -3, off: false },
      { name: 'obrubník', color: 1, trueColor: null, linetype: 'CONTINUOUS', lineweight: -3, off: false },
      { name: 'okraj cesty', color: 3, trueColor: null, linetype: 'DASHED', lineweight: -3, off: false },
      { name: 'vypnutá', color: 5, trueColor: null, linetype: 'CONTINUOUS', lineweight: -3, off: true },
    ]);
  });

  it('reads true colour and lineweight from a newer DXF', () => {
    const l = readDxfLayers(fixture('layers-2018.dxf'));
    assert.equal(l.length, 2);
    assert.deepEqual(l[1], { name: 'stromy', color: 3, trueColor: 0x3366cc, linetype: 'Continuous', lineweight: 35, off: false });
  });

  it('gives no layers for a DXF without a layer table', () => {
    assert.deepEqual(readDxfLayers('0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n'), []);
  });

  it('refuses a binary DXF', () => {
    assert.throws(() => readDxfLayers('AutoCAD Binary DXF\r\n\x1a\x00...'), /binary DXF/);
  });
});
