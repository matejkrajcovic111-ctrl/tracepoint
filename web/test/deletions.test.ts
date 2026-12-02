// Pending deletions in the browser: the same rule as the server (a point stays iff it is outside every 'remove' shape
// and inside every 'keep' shape of the deletions naming its scan), and their encoding for the point shader.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PointCloudMaterial } from 'potree-core';
import { deletionKeeps, encodeDeletions, planKeep, type Deletion, type V3 } from '../src/viewer/deletions.ts';
import { addDeletionFilter, patchMaterial } from '../src/viewer/shaderfix.ts';

const O: V3 = [-487000, -1212000, 250];
const at = (x: number, y: number, z: number) => [O[0] + x, O[1] + y, O[2] + z] as const;
// A camera at the origin looking down -Z (column-major): NDC = (x / -z, y / -z).
const LOOK = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0];
const SQ: [number, number][] = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
const box = (id: number, mode: 'remove' | 'keep', center: V3, size: V3, yaw = 0): Deletion =>
  ({ id, mode, shape: { box: { center, size, yaw } } });
const poly = (id: number, mode: 'remove' | 'keep', ...polys: [number, number][][]): Deletion =>
  ({ id, mode, shape: { polygons: polys.map((p) => ({ m: LOOK, poly: p })) } });

describe('deletionKeeps', () => {
  it('remove box: inside goes, outside stays (real coordinates, rotation honoured)', () => {
    const keeps = deletionKeeps([box(1, 'remove', [O[0], O[1], O[2]], [10, 2, 2], Math.PI / 2)], O);
    assert.equal(keeps(...at(0, 4, 0)), false);
    assert.equal(keeps(...at(4, 0, 0)), true);
  });
  it('keep polygons: the union of its polygons stays, whole depth', () => {
    const keeps = deletionKeeps([poly(1, 'keep', SQ, [[2, 2], [3, 2], [3, 3]])], O);
    assert.equal(keeps(...at(0.4, 0.4, -1)), true);
    assert.equal(keeps(...at(40, -40, -100)), true);
    assert.equal(keeps(...at(2.9, 2.1, -1)), true);
    assert.equal(keeps(...at(0.9, 0, -1)), false);
  });
  it('a remove polygon never deletes points behind its camera', () => {
    const keeps = deletionKeeps([poly(1, 'remove', SQ)], O);
    assert.equal(keeps(...at(0.1, 0.1, -3)), false);
    assert.equal(keeps(...at(0.1, 0.1, 3)), true);
  });
  it('several deletions: all must keep the point', () => {
    const keeps = deletionKeeps([poly(1, 'keep', SQ), box(2, 'remove', [O[0], O[1], O[2] - 5], [1, 1, 1])], O);
    assert.equal(keeps(...at(0.1, 0.1, -1)), true);
    assert.equal(keeps(...at(0.1, 0.1, -5)), false, 'kept by 1, removed by 2');
    assert.equal(keeps(...at(5, 0, -1)), false, 'outside the keep polygon');
  });
  it('no deletions: everything stays', () => assert.equal(deletionKeeps([], O)(...at(1, 2, 3)), true));
});

describe('encodeDeletions', () => {
  it('one 256-texel row per shape: header, box or bbox + matrix + corners', () => {
    const e = encodeDeletions([box(7, 'remove', [O[0] + 1, O[1] + 2, O[2] + 3], [4, 5, 6], 0.5), poly(8, 'keep', SQ, [[2, 2], [3, 2], [3, 3]])], O);
    assert.equal(e.width, 256);
    assert.equal(e.rows, 3);
    const t = (row: number, i: number) => [...e.data.subarray((row * 256 + i) * 4, (row * 256 + i) * 4 + 4)];
    assert.deepEqual(t(0, 0), [1, 0, 0, 0]);
    assert.deepEqual(t(0, 1).map((v) => Math.round(v * 1000) / 1000), [1, 2, 3, 0.5]);
    assert.deepEqual(t(0, 2), [4, 5, 6, 0]);
    assert.deepEqual(t(1, 0), [2, 1, 4, 1]);
    assert.deepEqual(t(1, 1), [-0.5, -0.5, 0.5, 0.5]);
    assert.deepEqual(t(1, 2), LOOK.slice(0, 4));
    assert.deepEqual(t(1, 5), LOOK.slice(12, 16));
    assert.deepEqual(t(1, 6), [-0.5, -0.5, 0, 0]);
    assert.deepEqual(t(2, 0), [2, 1, 3, 1]);
  });
  it('empty: no rows', () => assert.equal(encodeDeletions([], O).rows, 0));
});

describe('the point shader hides deleted points', () => {
  it('culls at the top of main, once, with its uniforms declared', () => {
    const vs = 'uniform mat4 modelMatrix;\nin vec3 position;\nvoid main() {\n\tgl_Position = vec4(position, 1.0);\n}';
    const out = addDeletionFilter(vs);
    assert.match(out, /uniform sampler2D tpDel;/);
    assert.match(out, /uniform float tpDelOn;/);
    assert.match(out, /uniform int tpDelRows;/);
    assert.match(out, /void main\(\) \{\n\tvec3 tpP = \(modelMatrix \* vec4\(position, 1\.0\)\)\.xyz;\n\tif \(tpDelOn > 0\.5 && tpDeleted\(tpDel, tpDelRows, tpP\)\) \{ gl_Position = vec4\(100\.0, 100\.0, 100\.0, 0\.0\); return; \}/);
    assert.match(out, /tpSelHit = tpSelOn > 0\.5 && tpDeleted\(tpSel, tpSelRows, tpP\);/);
    assert.equal(addDeletionFilter(out), out);
  });
  it('leaves an unknown shader alone', () => assert.equal(addDeletionFilter('void main() {}'), 'void main() {}'));
  it("applies to the installed potree-core's shader through patchMaterial", () => {
    const m = new PointCloudMaterial();
    patchMaterial(m);
    assert.match(m.vertexShader, /tpDeleted\(tpDel, tpDelRows, tpP\)/);
    assert.ok(m.uniforms.tpDel && m.uniforms.tpDelOn && m.uniforms.tpDelRows);
    assert.ok(m.uniforms.tpSel && m.uniforms.tpSelOn && m.uniforms.tpSelRows);
    // The selection (polygons drawn, not yet deleted) shows red, after every colour mode, the brightness step and the
    // shading (so selected points stay clearly red on surfaces turned away).
    const v = m.vertexShader;
    const tint = v.indexOf('if (tpSelHit) vColor.rgb = mix(vColor.rgb, vec3(1.0, 0.12, 0.08), 0.8);');
    assert.ok(tint > v.indexOf('rgbBrightness, 0.0, 1.0);') && tint > v.indexOf('vColor.rgb *= sqrt(1.0 - tpShade'));
  });
});

describe('the work-area filter (a plan polygon kept, everything else hidden)', () => {
  it('keeps exactly the points inside the plan polygon, at any height', () => {
    const o: V3 = [-487000, -1212000, 200];
    const sq: [number, number][] = [[-487010, -1212010], [-487000, -1212010], [-487000, -1212000], [-487010, -1212000]];
    const keeps = deletionKeeps([planKeep(sq, o)], o);
    assert.equal(keeps(-487005, -1212005, 150), true);
    assert.equal(keeps(-487005, -1212005, 900), true);
    assert.equal(keeps(-486999, -1212005, 250), false);
    assert.equal(keeps(-487005, -1211990, 250), false);
  });
  it('the area filter and a pending removal both hide', () => {
    const o: V3 = [0, 0, 0];
    const area = planKeep([[0, 0], [10, 0], [10, 10], [0, 10]], o);
    const box: Deletion = { id: 1, mode: 'remove', shape: { box: { center: [5, 5, 0], size: [2, 2, 2], yaw: 0 } } };
    const keeps = deletionKeeps([box, area], o);
    assert.equal(keeps(5, 5, 0), false);
    assert.equal(keeps(2, 2, 0), true);
    assert.equal(keeps(20, 2, 0), false);
  });
  it('encodes to one shader row with its corners, as a keep', () => {
    const e = encodeDeletions([planKeep([[0, 0], [10, 0], [10, 10]], [0, 0, 0])], [0, 0, 0]);
    assert.equal(e.rows, 1);
    assert.equal(e.data[2], 3);
    assert.equal(e.data[3], 1);
  });
});
