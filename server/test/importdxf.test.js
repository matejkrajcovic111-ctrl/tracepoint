// Reading drawn objects from an ASCII DXF (step 3 import).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readDxfEntities } from '../lib/importdxf.js';

const X = -487300, Y = -1212548;
const dxf = (...entities) => ['0', 'SECTION', '2', 'HEADER', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'BLOCKS', '0', 'BLOCK', '8', '0', '0', 'LINE', '8', 'inblock', '10', '1', '20', '1', '30', '0', '11', '2', '21', '2', '31', '0', '0', 'ENDBLK', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES', ...entities.flat(), '0', 'ENDSEC', '0', 'EOF'].join('\r\n');
const close = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
const closeV = (a, b, tol = 1e-6) => a.forEach((v, i) => close(v, b[i], tol));

describe('DXF import: reading objects', () => {
  it('LINE, POINT and CIRCLE with their layers (objects inside blocks are not read)', () => {
    const r = readDxfEntities(dxf(
      ['0', 'LINE', '8', 'obrubník', '10', String(X), '20', String(Y), '30', '266.5', '11', String(X + 3), '21', String(Y + 4), '31', '267'],
      ['0', 'POINT', '8', 'body', '10', String(X), '20', String(Y), '30', '265.25'],
      ['0', 'CIRCLE', '8', 'stĺpy', '10', String(X), '20', String(Y), '30', '1', '40', '0.35'],
    ));
    assert.deepEqual(r.entities, [
      { layer: 'obrubník', type: 'line', geometry: { a: [X, Y, 266.5], b: [X + 3, Y + 4, 267] } },
      { layer: 'body', type: 'point', geometry: { p: [X, Y, 265.25] } },
      { layer: 'stĺpy', type: 'circle', geometry: { c: [X, Y, 1], r: 0.35 } },
    ]);
  });

  it('LWPOLYLINE: vertices at its elevation, closed flag', () => {
    const r = readDxfEntities(dxf(['0', 'LWPOLYLINE', '8', 'budovy', '90', '3', '70', '1', '38', '250.5',
      '10', String(X), '20', String(Y), '10', String(X + 10), '20', String(Y), '10', String(X + 10), '20', String(Y + 5)]));
    assert.deepEqual(r.entities, [{ layer: 'budovy', type: 'polyline', geometry: { v: [[X, Y, 250.5], [X + 10, Y, 250.5], [X + 10, Y + 5, 250.5]], closed: true } }]);
  });

  it('a bulge becomes arc pieces through the right middle point', () => {
    // A half circle from (0,0) to (10,0), bulge 1 = 180° counter-clockwise: through (5,-5).
    const r = readDxfEntities(dxf(['0', 'LWPOLYLINE', '8', 'a', '90', '2', '70', '0',
      '10', String(X), '20', String(Y), '42', '1', '10', String(X + 10), '20', String(Y)]));
    const v = r.entities[0].geometry.v;
    assert.ok(v.length >= 37, `at most 5° per piece: ${v.length}`);
    closeV(v[0], [X, Y, 0]);
    closeV(v.at(-1), [X + 10, Y, 0]);
    closeV(v[(v.length - 1) / 2], [X + 5, Y - 5, 0], 1e-6);
  });

  it('POLYLINE 3D with VERTEX … SEQEND, closed', () => {
    const r = readDxfEntities(dxf(['0', 'POLYLINE', '8', 'hrana', '66', '1', '10', '0', '20', '0', '30', '0', '70', '9',
      '0', 'VERTEX', '8', 'hrana', '10', String(X), '20', String(Y), '30', '1', '70', '32',
      '0', 'VERTEX', '8', 'hrana', '10', String(X + 1), '20', String(Y), '30', '2', '70', '32',
      '0', 'VERTEX', '8', 'hrana', '10', String(X + 1), '20', String(Y + 1), '30', '3', '70', '32',
      '0', 'SEQEND', '8', 'hrana']));
    assert.deepEqual(r.entities, [{ layer: 'hrana', type: 'polyline', geometry: { v: [[X, Y, 1], [X + 1, Y, 2], [X + 1, Y + 1, 3]], closed: true } }]);
  });

  it('a 2D POLYLINE takes its elevation (group 30 of the POLYLINE)', () => {
    const r = readDxfEntities(dxf(['0', 'POLYLINE', '8', 'p', '66', '1', '10', '0', '20', '0', '30', '12.5', '70', '0',
      '0', 'VERTEX', '8', 'p', '10', String(X), '20', String(Y), '0', 'VERTEX', '8', 'p', '10', String(X + 1), '20', String(Y), '0', 'SEQEND']));
    assert.deepEqual(r.entities[0].geometry.v, [[X, Y, 12.5], [X + 1, Y, 12.5]]);
  });

  it('ARC: a polyline from the start to the end angle, counter-clockwise', () => {
    const r = readDxfEntities(dxf(['0', 'ARC', '8', 'a', '10', String(X), '20', String(Y), '30', '5', '40', '2', '50', '0', '51', '90']));
    const v = r.entities[0].geometry.v;
    assert.equal(r.entities[0].type, 'polyline');
    assert.ok(v.length >= 19);
    closeV(v[0], [X + 2, Y, 5]);
    closeV(v.at(-1), [X, Y + 2, 5]);
  });

  it('counts what it cannot read', () => {
    const r = readDxfEntities(dxf(['0', 'TEXT', '8', 't', '10', '0', '20', '0', '1', 'ahoj'], ['0', 'INSERT', '8', 't', '2', 'BLK'], ['0', 'TEXT', '8', 't'], ['0', 'MTEXT', '8', 't']));
    assert.deepEqual(r.entities, []);
    assert.deepEqual(r.skipped, { TEXT: 2, INSERT: 1, MTEXT: 1 });
  });

  it('refuses a binary DXF', () => {
    assert.throws(() => readDxfEntities('AutoCAD Binary DXF\r\n'), /binary/);
  });

  it('a polyline with fewer than 2 distinct places is skipped and counted', () => {
    const r = readDxfEntities(dxf(['0', 'LWPOLYLINE', '8', 'a', '90', '1', '70', '0', '10', '1', '20', '1']));
    assert.deepEqual(r.entities, []);
    assert.equal(r.skipped.LWPOLYLINE, 1);
  });

  it('a mirrored 2D object (extrusion 0,0,-1) is turned back into world coordinates', () => {
    const r = readDxfEntities(dxf(['0', 'CIRCLE', '8', 'm', '10', String(-X), '20', String(Y), '30', '-5', '40', '1', '210', '0', '220', '0', '230', '-1']));
    assert.deepEqual(r.entities[0].geometry, { c: [X, Y, 5], r: 1 });
  });
});
