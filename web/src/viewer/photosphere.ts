// The photo sphere: standing at a photo spot, every direction around shows what the photos of that moment saw that
// way (the K1's two fisheyes, or Lixel Studio's six perspective views), blended where they overlap and see-through
// over the cloud. Drawn on a sphere around the spot without depth (only the direction matters); the shader does what
// projectToPhoto in photocam.ts does, per pixel.
import {
  BackSide, Matrix3, Mesh, NoColorSpace, ShaderMaterial, LinearFilter, SphereGeometry, Texture, Vector3, Vector4,
} from 'three';
import { FAR_SURFACE, FISHEYE_MAX_THETA, EDGE_FADE, rotation, type PhotoCamera, type Photo } from './photocam';

/**
 * The cameras' height above the ground, used only when no points are loaded under the spot. NOT A GENERAL VALUE: measured
 * on one scan (motesice2511-1, six spots: 0.96-1.29 m); another operator or a pole mount differs. Normally the height
 * is measured from the cloud (groundHeightFrom).
 */
export const DEFAULT_GROUND_H = 1.2;

/** Photos one spot can use (the K1: 2 fisheyes; Lixel's perspective export: 6 views). */
export const MAX_SPOT_PHOTOS = 6;
const RADIUS = 50;

const vertexShader = /* glsl */ `
out vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const sampleFn = (i: number) => /* glsl */ `
  if (uModel[${i}] >= 0.0) {
    vec3 c = uR[${i}] * normalize(pt - uOff[${i}]);
    float r = length(c.xy);
    float th = atan(r, c.z);
    vec2 p = vec2(-1.0);
    float pri = 0.0;
    if (uModel[${i}] > 0.5) {
      if (th < uMaxTheta) {
        vec4 k = uDist[${i}];
        float t2 = th * th;
        float thd = th * (1.0 + t2 * (k.x + t2 * (k.y + t2 * (k.z + t2 * k.w))));
        p = uK[${i}].zw + uK[${i}].xy * (r > 1e-9 ? thd / r : 0.0) * c.xy;
        pri = clamp((uMaxTheta - th) / 0.1, 0.0, 1.0) * pow(1.0 - th / uMaxTheta, 3.0);
      }
    } else if (c.z > 1e-6) {
      p = uK[${i}].zw + uK[${i}].xy * c.xy / c.z;
      pri = pow(c.z / length(c), 3.0);
    }
    if (p.x >= 0.0 && p.x <= 1.0 && p.y >= 0.0 && p.y <= 1.0) {
      vec2 e = clamp(min(p, 1.0 - p) / uEdge, 0.0, 1.0);
      float w = e.x * e.y * pri;
      acc += vec4(texture(uTex${i}, vec2(p.x, 1.0 - p.y)).rgb * w, w);
      cover = max(cover, e.x * e.y);
    }
  }`;

const fragmentShader = /* glsl */ `
precision highp float;
in vec3 vDir;
${Array.from({ length: MAX_SPOT_PHOTOS }, (_, i) => `uniform sampler2D uTex${i};`).join('\n')}
uniform mat3 uR[${MAX_SPOT_PHOTOS}];
uniform vec4 uK[${MAX_SPOT_PHOTOS}];
uniform vec4 uDist[${MAX_SPOT_PHOTOS}];
uniform float uModel[${MAX_SPOT_PHOTOS}];
uniform vec3 uOff[${MAX_SPOT_PHOTOS}];
uniform float uGroundH;
uniform float uFar;
uniform float uMaxTheta;
uniform float uEdge;
uniform float uOpacity;
void main() {
  vec3 dir = normalize(vDir);
  // What this ray meets (the ground under the spot, or far away), then each photo from its own camera (photoRay).
  vec3 pt = dir * (dir.z < 0.0 ? min(uFar, uGroundH / -dir.z) : uFar);
  vec4 acc = vec4(0.0);
  float cover = 0.0;
  ${Array.from({ length: MAX_SPOT_PHOTOS }, (_, i) => sampleFn(i)).join('\n')}
  if (acc.a <= 1e-6) discard;
  gl_FragColor = vec4(acc.rgb / acc.a, uOpacity * cover);
}`;

export interface SpotPhoto { url: string; photo: Photo; cam: PhotoCamera }

/**
 * The sphere for one spot (center: relative to the project origin; spot: the same in project coordinates, which the
 * photos' centres are in), once its photos have loaded. groundH: how high the spot is above the ground.
 */
/**
 * One photo as a texture, decoded off the page's main thread (createImageBitmap): a full-size 4000 × 3000 photo
 * decoded while drawing froze the page for 200-330 ms at every spot. Flipped while decoding, as three.js flips
 * images on upload (the shader reads it that way).
 */
async function loadPhotoTexture(url: string): Promise<Texture> {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`Photo ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), { imageOrientation: 'flipY' });
  const t = new Texture(bmp);
  t.flipY = false;
  t.colorSpace = NoColorSpace; // drawn as stored, like the other colours on screen
  t.anisotropy = 4;
  // No mipmaps: at the photo view's zoom the photo is always enlarged on screen (17 px per degree), and they cost a
  // third more GPU memory.
  t.generateMipmaps = false;
  t.minFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}

export async function makePhotoSphere(
  center: [number, number, number], spot: [number, number, number], photos: SpotPhoto[], opacity: number, groundH = DEFAULT_GROUND_H,
): Promise<Mesh<SphereGeometry, ShaderMaterial>> {
  const list = photos.slice(0, MAX_SPOT_PHOTOS);
  const textures = await Promise.all(list.map((s) => loadPhotoTexture(s.url).catch(() => null)));
  if (!textures.some(Boolean)) throw new Error('No photo could be loaded.');
  const uniforms: Record<string, { value: unknown }> = {
    uR: { value: Array.from({ length: MAX_SPOT_PHOTOS }, () => new Matrix3()) },
    uK: { value: Array.from({ length: MAX_SPOT_PHOTOS }, () => new Vector4()) },
    uDist: { value: Array.from({ length: MAX_SPOT_PHOTOS }, () => new Vector4()) },
    uModel: { value: new Array(MAX_SPOT_PHOTOS).fill(-1) },
    uOff: { value: Array.from({ length: MAX_SPOT_PHOTOS }, () => new Vector3()) },
    uGroundH: { value: groundH },
    uFar: { value: FAR_SURFACE },
    uMaxTheta: { value: FISHEYE_MAX_THETA },
    uEdge: { value: EDGE_FADE },
    uOpacity: { value: opacity },
  };
  for (let i = 0; i < MAX_SPOT_PHOTOS; i++) uniforms[`uTex${i}`] = { value: null as Texture | null };
  list.forEach((s, i) => {
    const tex = textures[i];
    if (!tex) return;
    const R = rotation(s.photo.q);
    (uniforms.uR.value as Matrix3[])[i].set(...R[0], ...R[1], ...R[2]); // row by row
    const c = s.cam;
    (uniforms.uK.value as Vector4[])[i].set(c.fx / c.w, c.fy / c.h, c.cx / c.w, c.cy / c.h);
    const k = c.k ?? [0, 0, 0, 0];
    (uniforms.uDist.value as Vector4[])[i].set(k[0] ?? 0, k[1] ?? 0, k[2] ?? 0, k[3] ?? 0);
    (uniforms.uModel.value as number[])[i] = c.model === 'kb4' ? 1 : 0;
    const p = s.photo.p;
    (uniforms.uOff.value as Vector3[])[i].set(p[0] - spot[0], p[1] - spot[1], p[2] - spot[2]);
    uniforms[`uTex${i}`].value = tex;
  });
  // Unused sampler slots still need a texture bound: the first photo (never read: its model is -1).
  const first = textures.find(Boolean)!;
  for (let i = 0; i < MAX_SPOT_PHOTOS; i++) if (!uniforms[`uTex${i}`].value) uniforms[`uTex${i}`].value = first;
  const material = new ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, depthTest: false, depthWrite: false, side: BackSide,
  });
  const mesh = new Mesh(new SphereGeometry(RADIUS, 96, 64), material);
  mesh.position.set(...center);
  mesh.frustumCulled = false;
  return mesh;
}

/** How high the spot is above the ground the photos are laid on (measured again once the points around it load). */
export function setSphereGround(mesh: Mesh<SphereGeometry, ShaderMaterial>, groundH: number) {
  mesh.material.uniforms.uGroundH.value = groundH;
}

/** The sphere's photos (each once), e.g. to send them to the GPU one per frame before it is shown. */
export function sphereTextures(mesh: Mesh<SphereGeometry, ShaderMaterial>): Texture[] {
  const out = new Set<Texture>();
  for (const [name, u] of Object.entries(mesh.material.uniforms)) if (name.startsWith('uTex') && u.value) out.add(u.value as Texture);
  return [...out];
}

export function setSphereOpacity(mesh: Mesh<SphereGeometry, ShaderMaterial>, opacity: number) {
  mesh.material.uniforms.uOpacity.value = opacity;
}

export function disposePhotoSphere(mesh: Mesh<SphereGeometry, ShaderMaterial>) {
  const seen = new Set<Texture>();
  for (const [name, u] of Object.entries(mesh.material.uniforms)) {
    if (name.startsWith('uTex') && u.value && !seen.has(u.value as Texture)) {
      const t = u.value as Texture;
      seen.add(t);
      t.dispose();
      (t.image as ImageBitmap | undefined)?.close?.();
    }
  }
  mesh.material.dispose();
  mesh.geometry.dispose();
}
