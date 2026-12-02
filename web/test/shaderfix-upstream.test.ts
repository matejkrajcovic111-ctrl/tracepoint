// Guards the potree-core upgrade path: the colour-mode fix must still apply to the installed potree-core's shader.
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { PointCloudMaterial } from 'potree-core';
import { patchMaterial } from '../src/viewer/shaderfix.ts';

it("applies to the installed potree-core's point shader", () => {
  const m = new PointCloudMaterial();
  patchMaterial(m);
  assert.ok(m.vertexShader.includes('tracepoint: colour modes for new_format'),
    'potree-core changed its colour selection; check whether the new_format bug is fixed upstream and update shaderfix.ts');
});

it('the brightness step uses uniforms the installed shader declares', () => {
  const m = new PointCloudMaterial();
  patchMaterial(m);
  assert.match(m.vertexShader, /uniform float rgbGamma;/);
  assert.match(m.vertexShader, /uniform float rgbBrightness;/);
  assert.match(m.vertexShader, /vColor\.rgb = clamp\(pow\(max\(vColor\.rgb, vec3\(0\.0\)\), vec3\(rgbGamma\)\) \+ rgbBrightness, 0\.0, 1\.0\);/);
});

it('adds ground height, repeating bands and capture time to the installed shader', () => {
  const m = new PointCloudMaterial();
  patchMaterial(m);
  const v = m.vertexShader;
  assert.match(v, /^in float gpsTime;$/m);
  assert.match(v, /^uniform float tpBand;$/m);
  assert.match(v, /^uniform float tpGroundOn;$/m);
  assert.match(v, /^uniform sampler2D tpGround;$/m);
  assert.match(v, /^uniform vec4 tpGroundBox;$/m);
  // Elevation: above the ground surface when on, the ramp repeating when banded.
  assert.match(v, /float w = \(world\.z - tpGroundAt\(world\.xy\) - heightMin\) \/ \(heightMax - heightMin\);/);
  assert.match(v, /if \(tpBand > 0\.0\) w = fract\(w\);/);
  // Time replaces the (unused) point source colours.
  assert.match(v, /tpColor = texture\(gradient, vec2\(gpsTime, 1\.0 - gpsTime\)\)\.rgb;/);
  assert.doesNotMatch(v, /tpColor = getSourceID\(\);/);
  // Every tracepoint uniform exists on the material, so three.js uploads it.
  for (const u of ['tpBand', 'tpGroundOn', 'tpGround', 'tpGroundBox']) assert.ok(u in m.uniforms, u);
});

it('adding the modes is idempotent', () => {
  const m = new PointCloudMaterial();
  patchMaterial(m);
  const once = m.vertexShader;
  m.updateShaderSource();
  assert.equal(m.vertexShader, once);
});

it('hides the unticked classes in every colour mode, not only in classification colours', () => {
  const m = new PointCloudMaterial();
  patchMaterial(m);
  const v = m.vertexShader;
  assert.match(v, /uniform int tpClassHide;/);
  const main = v.indexOf('void main() {');
  assert.ok(v.indexOf('in float classification;') >= 0 && v.indexOf('in float classification;') < main, 'classification attribute declared before main');
  const cull = v.indexOf('((tpClassHide >> (int(classification + 0.5) & 31)) & 1) != 0', main);
  assert.ok(cull > main, 'class cull inside main');
  assert.ok(cull < v.indexOf('vColor', main), 'culled before any colour work');
  assert.equal((m.uniforms as unknown as Record<string, { value: unknown }>).tpClassHide.value, 0);
});

it('shades points by their normal like 3Dsurvey, after the colour and brightness, before the selection tint', () => {
  const m = new PointCloudMaterial();
  patchMaterial(m);
  const v = m.vertexShader;
  assert.match(v, /uniform float tpShadeOn;/);
  assert.match(v, /uniform float tpShade;/);
  const bright = v.indexOf('vColor.rgb = clamp(pow(max(vColor.rgb, vec3(0.0)), vec3(rgbGamma)) + rgbBrightness, 0.0, 1.0);');
  const shade = v.indexOf('vColor.rgb *= sqrt(1.0 - tpShade * (1.0 - tpN.z * tpN.z));');
  const tint = v.indexOf('if (tpSelHit)');
  assert.ok(bright > 0 && shade > bright && tint > shade, 'order: brightness, shading, selection tint');
  assert.match(v, /vec3 tpN = abs\(normalize\(\(modelViewMatrix \* vec4\(normal, 0\.0\)\)\.xyz\)\);/);
  const u = m.uniforms as unknown as Record<string, { value: unknown }>;
  assert.equal(u.tpShadeOn.value, 0, 'off until a scan has normals');
});
