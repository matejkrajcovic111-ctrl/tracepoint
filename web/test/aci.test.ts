import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { aciToHex, layerColor } from '../src/cad/aci.ts';

describe('AutoCAD colour index', () => {
  it('gives the standard colours', () => {
    assert.equal(aciToHex(1), '#ff0000');
    assert.equal(aciToHex(2), '#ffff00');
    assert.equal(aciToHex(3), '#00ff00');
    assert.equal(aciToHex(5), '#0000ff');
    assert.equal(aciToHex(8), '#808080');
    assert.equal(aciToHex(10), '#ff0000');
    assert.equal(aciToHex(11), '#ff7f7f');
    assert.equal(aciToHex(12), '#cc0000');
    assert.equal(aciToHex(14), '#990000');
    assert.equal(aciToHex(30), '#ff7f00');
    assert.equal(aciToHex(250), '#333333');
    assert.equal(aciToHex(255), '#ffffff');
  });

  it('clamps an out-of-range index to 7', () => {
    assert.equal(aciToHex(256), '#ffffff');
    assert.equal(aciToHex(0), '#ffffff');
  });

  it('shows colour 7 white on dark and black on light; true colour wins', () => {
    assert.equal(layerColor({ color: 7, trueColor: null }, 'dark'), '#ffffff');
    assert.equal(layerColor({ color: 7, trueColor: null }, 'light'), '#000000');
    assert.equal(layerColor({ color: 1, trueColor: 0x3366cc }, 'dark'), '#3366cc');
    assert.equal(layerColor({ color: 3, trueColor: null }, 'light'), '#00ff00');
  });
});
