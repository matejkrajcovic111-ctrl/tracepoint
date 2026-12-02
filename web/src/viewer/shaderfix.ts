// potree-core 2.0.17 colours PotreeConverter 2 data ("new_format") always from RGB: its vertex shader checks
// `#ifdef new_format` before the colour mode. This rewrites that one line so RGB keeps its fast path and every
// other mode (height, intensity, classification) goes through the normal colour code, widened to the vec4 that
// new_format uses. With potree-core's default encodings the shader ends by converting linear → sRGB; ramp colours are
// pre-converted for that case. tracepoint sets the input encoding to linear (pointview.ts), so neither runs. Pure string work, unit-tested; pointview.ts applies it whenever potree-core rebuilds a shader.

const NEW_FORMAT_FIRST = /#ifdef new_format\s*\n(\s*)vColor = rgba;\s*\n(\s*)#elif defined color_type_rgb\s*\n/;
const MARK = '// tracepoint: colour modes for new_format';

export function fixColorModes(vertexShader: string): string {
  if (vertexShader.includes(MARK)) return vertexShader;
  const start = vertexShader.search(NEW_FORMAT_FIRST);
  if (start < 0) return vertexShader; // shader changed upstream: leave it alone
  // The chain ends at the first #endif at its own nesting level.
  let depth = 0, end = -1;
  const re = /#(if|ifdef|ifndef|endif)\b/g;
  re.lastIndex = start;
  for (let m = re.exec(vertexShader); m; m = re.exec(vertexShader)) {
    if (m[1] === 'endif') { depth--; if (depth === 0) { end = m.index + m[0].length; break; } } else depth++;
  }
  if (end < 0) return vertexShader;
  const chain = vertexShader.slice(start, end)
    .replace(NEW_FORMAT_FIRST, (_all, _i1: string, i2: string) => `${i2}#if defined color_type_rgb\n`)
    .replace(/\bvColor\s*=/g, 'tpColor =');
  const fixed = `${MARK}
	#if defined new_format && defined color_type_rgb
		vColor = rgba;
	#else
		vec3 tpColor = vec3(1.0);
${chain}
		#if defined new_format && defined output_color_encoding_linear && defined input_color_encoding_sRGB
			vColor = toLinear(vec4(tpColor, 1.0)); // undone by the shader's final fromLinear: ramps keep their colours
		#elif defined new_format
			vColor = vec4(tpColor, 1.0);
		#else
			vColor = tpColor;
		#endif
	#endif
	#if defined new_format
		// tracepoint brightness (Display panel): rgbGamma / rgbBrightness, every colour mode.
		vColor.rgb = clamp(pow(max(vColor.rgb, vec3(0.0)), vec3(rgbGamma)) + rgbBrightness, 0.0, 1.0);
	#endif`;
  return vertexShader.slice(0, start) + fixed + vertexShader.slice(end);
}

const MODES_MARK = '// tracepoint: ground, bands, capture time';
const ELEVATION = /float w = \(world\.z - heightMin\) \/ \(heightMax - heightMin\);(\s*)return texture\(gradient, vec2\(w, 1\.0 - w\)\)\.rgb;/;

/**
 * tracepoint's extra colouring (Display panel), on top of fixColorModes:
 * - height above the scan's ground surface (a float texture over the scan's area) when tpGroundOn is 1;
 * - the height ramp repeating every band (heightMin..heightMax is one band) when tpBand is 1;
 * - capture time: potree-core's point source colour type (unused: the Lixel writes 0) becomes the ramp over gpsTime,
 *   the node attribute gps-time renamed (brotlipool.ts), which potree-core already scales to 0..1 over the scan.
 * Unknown shaders are left alone.
 */
export function addTracepointModes(vertexShader: string): string {
  if (vertexShader.includes(MODES_MARK) || !ELEVATION.test(vertexShader)) return vertexShader;
  const decl = /^uniform sampler2D gradient;$/m;
  if (!decl.test(vertexShader)) return vertexShader;
  return vertexShader
    .replace(decl, `uniform sampler2D gradient;
${MODES_MARK}
in float gpsTime;
uniform float tpBand;
uniform float tpGroundOn;
uniform sampler2D tpGround;
uniform vec4 tpGroundBox;
float tpGroundAt(vec2 xy) {
	if (tpGroundOn < 0.5) return 0.0;
	return texture(tpGround, (xy - tpGroundBox.xy) / tpGroundBox.zw).r;
}`)
    .replace(ELEVATION, (_all, ws: string) =>
      `float w = (world.z - tpGroundAt(world.xy) - heightMin) / (heightMax - heightMin);${ws}if (tpBand > 0.0) w = fract(w);${ws}return texture(gradient, vec2(w, 1.0 - w)).rgb;`)
    .replace(/tpColor = getSourceID\(\);/, 'tpColor = texture(gradient, vec2(gpsTime, 1.0 - gpsTime)).rgb;');
}

const DELETE_MARK = '// tracepoint: pending deletions';
const BRIGHTNESS = 'vColor.rgb = clamp(pow(max(vColor.rgb, vec3(0.0)), vec3(rgbGamma)) + rgbBrightness, 0.0, 1.0);';

/**
 * Pending deletions and the selection (deletions.ts encodeDeletions: one texture row per shape). A point is deleted
 * when, for some deletion, being inside its shapes differs from its mode (remove: inside goes; keep: outside goes);
 * deleted points are culled first in main(), like potree-core's own (w = 0 puts the point outside the view). The
 * selection (polygons drawn but not yet deleted, encoded as one 'remove' deletion) colours its points red, after the
 * colour modes and the brightness step, like 3Dsurvey. Unknown shaders are left alone.
 */
export function addDeletionFilter(vertexShader: string): string {
  if (vertexShader.includes(DELETE_MARK)) return vertexShader;
  const main = /void main\(\) \{\n/;
  if (!main.test(vertexShader) || !/uniform mat4 modelMatrix;/.test(vertexShader) || !/in vec3 position;/.test(vertexShader)) return vertexShader;
  // Unticked point classes are culled here, so they stay hidden in every colour mode (not only in classification
  // colours, where potree-core's palette alpha would hide them).
  const classCull = /in float classification;/.test(vertexShader)
    ? '\n\tif (tpClassHide != 0 && ((tpClassHide >> (int(classification + 0.5) & 31)) & 1) != 0) { gl_Position = vec4(100.0, 100.0, 100.0, 0.0); return; }' : '';
  const out = vertexShader.replace(main, `${DELETE_MARK}
uniform float tpShadeOn;
uniform float tpShade;
uniform int tpClassHide;
uniform sampler2D tpDel;
uniform float tpDelOn;
uniform int tpDelRows;
uniform sampler2D tpSel;
uniform float tpSelOn;
uniform int tpSelRows;
bool tpSelHit = false;
vec4 tpTexel(sampler2D t, int row, int i) { return texelFetch(t, ivec2(i, row), 0); }
bool tpInPolygon(sampler2D t, int row, int n, vec2 p) {
	bool inside = false;
	vec2 b = tpTexel(t, row, 6 + n - 1).xy;
	for (int i = 0; i < 250; i++) {
		if (i >= n) break;
		vec2 a = tpTexel(t, row, 6 + i).xy;
		if ((a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
		b = a;
	}
	return inside;
}
bool tpInShape(sampler2D t, int row, vec4 h, vec3 p) {
	bool hit = false;
	if (h.x < 1.5) {
		vec4 c = tpTexel(t, row, 1);
		vec3 s = tpTexel(t, row, 2).xyz;
		vec3 d = p - c.xyz;
		float cs = cos(c.w), sn = sin(c.w);
		hit = abs(cs * d.x + sn * d.y) <= s.x * 0.5 && abs(-sn * d.x + cs * d.y) <= s.y * 0.5 && abs(d.z) <= s.z * 0.5;
	} else {
		vec4 q = mat4(tpTexel(t, row, 2), tpTexel(t, row, 3), tpTexel(t, row, 4), tpTexel(t, row, 5)) * vec4(p, 1.0);
		if (q.w > 1e-9) {
			vec2 n = q.xy / q.w;
			vec4 bb = tpTexel(t, row, 1);
			if (n.x >= bb.x && n.y >= bb.y && n.x <= bb.z && n.y <= bb.w) hit = tpInPolygon(t, row, int(h.z + 0.5), n);
		}
	}
	return hit;
}
bool tpDeleted(sampler2D t, int rows, vec3 p) {
	int cur = -1;
	bool inside = false;
	float keep = 0.0;
	for (int r = 0; r < 4096; r++) {
		if (r >= rows) break;
		vec4 h = tpTexel(t, r, 0);
		int d = int(h.y + 0.5);
		if (d != cur) {
			if (cur >= 0 && inside != (keep > 0.5)) return true;
			cur = d; inside = false; keep = h.w;
		}
		if (!inside && tpInShape(t, r, h, p)) inside = true;
	}
	return cur >= 0 && inside != (keep > 0.5);
}
void main() {${classCull}
	vec3 tpP = (modelMatrix * vec4(position, 1.0)).xyz;
	if (tpDelOn > 0.5 && tpDeleted(tpDel, tpDelRows, tpP)) { gl_Position = vec4(100.0, 100.0, 100.0, 0.0); return; }
	tpSelHit = tpSelOn > 0.5 && tpDeleted(tpSel, tpSelRows, tpP);
`);
  // Shading like 3Dsurvey (its point shader, read from 3Dsurvey.exe): the colour darkens as the surface turns away
  // from the view, c · √(1 − s·(1 − n_z²)) with n the view-space normal (absolute: the normals' orientation is not
  // known). Only for scans that have normals (tpShadeOn, set per scan in pointview.ts).
  const shading = /in vec3 normal;/.test(vertexShader) && /uniform mat4 modelViewMatrix;/.test(vertexShader)
    ? '\n\t\tif (tpShadeOn > 0.5 && dot(normal, normal) > 1e-6) {\n\t\t\tvec3 tpN = abs(normalize((modelViewMatrix * vec4(normal, 0.0)).xyz));\n\t\t\tvColor.rgb *= sqrt(1.0 - tpShade * (1.0 - tpN.z * tpN.z));\n\t\t}' : '';
  return out.replace(BRIGHTNESS, `${BRIGHTNESS}${shading}\n\t\tif (tpSelHit) vColor.rgb = mix(vColor.rgb, vec3(1.0, 0.12, 0.08), 0.8);`);
}

interface PatchableMaterial { vertexShader: string; needsUpdate: boolean; updateShaderSource(): void; uniforms?: Record<string, { value: unknown }> }
const patched = new WeakSet<object>();

/** Make a potree-core PointCloudMaterial keep the fix through its own shader rebuilds. */
export function patchMaterial(m: PatchableMaterial) {
  if (patched.has(m)) return;
  patched.add(m);
  const rebuild = m.updateShaderSource.bind(m);
  if (m.uniforms) {
    m.uniforms.tpBand ??= { value: 0 };
    m.uniforms.tpGroundOn ??= { value: 0 };
    m.uniforms.tpGround ??= { value: null };
    m.uniforms.tpGroundBox ??= { value: [0, 0, 1, 1] };
    m.uniforms.tpClassHide ??= { value: 0 };
    m.uniforms.tpShadeOn ??= { value: 0 };
    m.uniforms.tpShade ??= { value: 0.8 };
    m.uniforms.tpDel ??= { value: null };
    m.uniforms.tpDelOn ??= { value: 0 };
    m.uniforms.tpDelRows ??= { value: 0 };
    m.uniforms.tpSel ??= { value: null };
    m.uniforms.tpSelOn ??= { value: 0 };
    m.uniforms.tpSelRows ??= { value: 0 };
  }
  m.updateShaderSource = () => {
    rebuild();
    m.vertexShader = addDeletionFilter(addTracepointModes(fixColorModes(m.vertexShader)));
    m.needsUpdate = true;
  };
  m.updateShaderSource();
}
