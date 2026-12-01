import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fixColorModes, patchMaterial } from '../src/viewer/shaderfix.ts';

// The colour selection of potree-core 2.0.17's point vertex shader (shortened, same structure).
const SHADER = `void main() {
	// POINT COLOR SELECTION
	#ifdef new_format
		vColor = rgba;
	#elif defined color_type_rgb
		vColor = getRGB();
	#elif defined color_type_height
		vColor = getElevation();
	#elif defined color_type_intensity
		float w = getIntensity();
		vColor = vec3(w);
	#elif defined color_type_classification
		vec4 cl = getClassification();
		vColor = cl.rgb;
	#endif

	#if !defined color_type_composite && defined color_type_classification
		if (getClassification().a == 0.0) { return; }
	#endif
}`;

/** Tiny preprocessor for the directives used here, to check which assignments survive per set of defines. */
function preprocess(src: string, defines: string[]): string {
  const isDef = (expr: string) => expr.split('&&').every((p) => {
    const t = p.trim(); const neg = t.startsWith('!');
    const name = t.replace(/^!?\s*defined\s*\(?\s*/, '').replace(/\)?\s*$/, '');
    return defines.includes(name) !== neg;
  });
  const out: string[] = []; const stack: { active: boolean; taken: boolean; parent: boolean }[] = [];
  const active = () => stack.every((s) => s.active);
  for (const line of src.split('\n')) {
    const t = line.trim();
    let m;
    if ((m = t.match(/^#ifdef (\w+)/))) { const p = active(); const a = defines.includes(m[1]); stack.push({ active: a, taken: a, parent: p }); }
    else if ((m = t.match(/^#if (.*)/))) { const p = active(); const a = isDef(m[1]); stack.push({ active: a, taken: a, parent: p }); }
    else if ((m = t.match(/^#elif (.*)/))) { const s = stack[stack.length - 1]; s.active = !s.taken && isDef(m[1]); s.taken ||= s.active; }
    else if (t === '#else') { const s = stack[stack.length - 1]; s.active = !s.taken; s.taken = true; }
    else if (t === '#endif') stack.pop();
    else if (active()) out.push(t);
  }
  return out.join('\n');
}

describe('fixColorModes', () => {
  const fixed = fixColorModes(SHADER);

  it('keeps RGB on the fast path for new_format data', () => {
    const code = preprocess(fixed, ['new_format', 'color_type_rgb']);
    assert.match(code, /vColor = rgba;/);
    assert.doesNotMatch(code, /tpColor/);
  });

  it('uses the height ramp for new_format data when height is chosen (the upstream bug)', () => {
    assert.match(preprocess(SHADER, ['new_format', 'color_type_height']), /vColor = rgba;/); // before: always RGB
    const code = preprocess(fixed, ['new_format', 'color_type_height']);
    assert.match(code, /tpColor = getElevation\(\);/);
    assert.match(code, /vColor = vec4\(tpColor, 1\.0\);/);
    assert.doesNotMatch(code, /rgba/);
  });

  it('pre-converts ramp colours that the shader will convert to sRGB at the end', () => {
    const code = preprocess(fixed, ['new_format', 'color_type_height', 'output_color_encoding_linear', 'input_color_encoding_sRGB']);
    assert.match(code, /vColor = toLinear\(vec4\(tpColor, 1\.0\)\);/);
  });

  it('handles intensity and classification the same way', () => {
    assert.match(preprocess(fixed, ['new_format', 'color_type_intensity']), /tpColor = vec3\(w\);/);
    assert.match(preprocess(fixed, ['new_format', 'color_type_classification']), /tpColor = cl\.rgb;/);
  });

  it('leaves old-format data working (vec3 colour)', () => {
    const code = preprocess(fixed, ['color_type_rgb']);
    assert.match(code, /tpColor = getRGB\(\);/);
    assert.match(code, /vColor = tpColor;/);
  });

  it('does not touch code after the colour chain', () => {
    assert.ok(fixed.includes('if (getClassification().a == 0.0) { return; }'));
  });

  it('is idempotent and leaves unknown shaders alone', () => {
    assert.equal(fixColorModes(fixed), fixed);
    assert.equal(fixColorModes('void main() { vColor = rgba; }'), 'void main() { vColor = rgba; }');
  });
});

describe('patchMaterial', () => {
  it('re-applies the fix whenever the material rebuilds its shader', () => {
    const m = { vertexShader: '', needsUpdate: false, rebuilds: 0,
      updateShaderSource() { this.rebuilds++; this.vertexShader = SHADER; } };
    patchMaterial(m);
    assert.ok(m.vertexShader.includes('tracepoint: colour modes'));
    m.vertexShader = 'stale';
    m.updateShaderSource(); // what potree-core does on every colour/shape/size change
    assert.ok(m.vertexShader.includes('tracepoint: colour modes'));
    assert.equal(m.needsUpdate, true);
    patchMaterial(m); // second call is a no-op
    assert.equal(m.rebuilds, 2);
  });
});
