// Measurements (DI) are polylines with props.measure: the server keeps the flag and the DXF export writes the values.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { validateEntity } from '../lib/entities.js';
import { measureTexts, toDxf } from '../lib/export.js';

const A = [-487300.556, -1212548.976, 266.002];
const B = [A[0] + 3, A[1] + 4, A[2] + 0.5];
const C = [A[0] + 3, A[1] + 10, A[2] - 0.5];

describe('measurement polylines', () => {
  it('keep props.measure = true; drop anything else', () => {
    assert.deepEqual(validateEntity('polyline', { v: [A, B] }, { measure: true }).props, { measure: true });
    assert.deepEqual(validateEntity('polyline', { v: [A, B] }, { measure: 'yes', x: 1 }).props, {});
    assert.deepEqual(validateEntity('line', { a: A, b: B }, { measure: true }).props, {});
  });

  it('measureTexts: each stretch at its middle; a total from two stretches on', () => {
    assert.deepEqual(measureTexts([A, B]), [{ p: [A[0] + 1.5, A[1] + 2, A[2] + 0.25], text: 'd=5.000 s=5.025 dh=+0.500 10.0%' }]);
    const t = measureTexts([A, B, C]);
    assert.equal(t.length, 3);
    assert.equal(t[1].text, 'd=6.000 s=6.083 dh=-1.000 -16.7%');
    assert.deepEqual(t[2], { p: C, text: 'SUM d=11.000 s=11.108' });
    assert.equal(measureTexts([A, [A[0], A[1], A[2] + 2]])[0].text, 'd=0.000 s=2.000 dh=+2.000 -');
  });

  it('toDxf writes the texts on the measurement layer (2D: at Z 0); plain polylines get none', () => {
    const ent = (props) => ({ layer: 'MERANIE', type: 'polyline', geometry: { v: [A, B] }, props });
    const dxf = toDxf({ layers: [{ name: '0', color: 7 }, { name: 'MERANIE', color: 30 }], entities: [ent({ measure: true })] });
    assert.ok(dxf.includes('d=5.000 s=5.025 dh=+0.500 10.0%'));
    assert.ok(/TEXT\r\n(?:.*\r\n){7}MERANIE\r\n/.test(dxf), 'on the layer MERANIE');
    const flat = toDxf({ layers: [{ name: '0', color: 7 }], entities: [ent({ measure: true })], mode: '2d' });
    assert.ok(flat.includes('d=5.000'));
    assert.ok(!flat.includes('266.'), 'no heights in 2D');
    const plain = toDxf({ layers: [{ name: '0', color: 7 }], entities: [ent({})] });
    assert.ok(!plain.includes('d=5.000'));
  });
});

describe('contour lines', () => {
  it('a polyline keeps its contour height (and whether it is an index line); nonsense is dropped', () => {
    assert.deepEqual(validateEntity('polyline', { v: [A, B] }, { contour: 255.5 }).props, { contour: 255.5 });
    assert.deepEqual(validateEntity('polyline', { v: [A, B] }, { contour: 255, index: true }).props, { contour: 255, index: true });
    assert.deepEqual(validateEntity('polyline', { v: [A, B] }, { contour: 'x', index: true }).props, {});
    assert.deepEqual(validateEntity('line', { a: A, b: B }, { contour: 255 }).props, {});
  });
});

describe('contour lines in the DXF', () => {
  it('an index contour gets its height as TEXT on its layer (2D and 3D); other contours none', () => {
    const layers = [{ name: '0', color: 7 }, { name: 'VRSTEVNICE_HLAVNE', color: 7 }];
    const v = [[A[0], A[1], 255], [A[0] + 10, A[1], 255], [A[0] + 20, A[1], 255]];
    const entities = [{ layer: 'VRSTEVNICE_HLAVNE', type: 'polyline', geometry: { v, closed: false }, props: { contour: 255, index: true } },
      { layer: '0', type: 'polyline', geometry: { v: v.map(([x, y]) => [x, y + 5, 255.5]), closed: false }, props: { contour: 255.5 } }];
    for (const mode of ['2d', '3d']) {
      const dxf = toDxf({ layers, entities, mode });
      const texts = dxf.split('\r\n').map((l, i, all) => (l === 'TEXT' ? all.slice(i, i + 30) : null)).filter(Boolean);
      assert.equal(texts.length, 1, mode);
      assert.ok(texts[0].includes('255.00'));
      assert.ok(texts[0].includes('VRSTEVNICE_HLAVNE'));
    }
  });
});
