// Scan photos: Lixel Studio's perspective/ folder (a COLMAP text model: pinhole cameras, one pose per photo) and
// map_config.json (the offset of that frame) → an index in project coordinates for the viewer's photo view.
// Photos live beside the scan folder, not in it: cleaning and classification replace the scan folder.
import path from 'node:path';

const NAME = /^camera_\d{1,2}\/[A-Za-z0-9._-]{1,120}\.jpg$/;

/** The photos folder of a scan. */
export const photosDir = (cfg, projectId, scanId) => path.join(cfg.projectsDir, String(projectId), 'photos', String(scanId));

/** Index name camera_k/file.jpg ↔ the flat name it is uploaded and stored under, camera_k__file.jpg. */
export const photoFileName = (name) => name.replace('/', '__');

/** A JPEG's width from its frame header (SOF0-SOF15 but DHT/JPG/DAC), or null when it cannot be read. */
export function jpegWidth(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const m = buf[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue; }
    if (m === 0xd9 || m === 0xda) return null;
    const len = buf.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return buf.readUInt16BE(i + 7);
    i += 2 + len;
  }
  return null;
}
export function storedName(file) {
  const name = String(file).replace('__', '/');
  return NAME.test(name) ? name : null;
}

const lines = (text) => String(text).split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));

/**
 * { cameras: { id: { w, h, fx, fy, cx, cy } }, photos: [{ name, cam, p: [x, y, z], q: [w, x, y, z] }] }
 * p is the camera centre in project coordinates, q the COLMAP rotation (world → camera; camera looks along +z, x
 * right, y down).
 */
export function parsePhotoIndex(camerasTxt, imagesTxt, mapConfigJson) {
  let cfg;
  try { cfg = JSON.parse(mapConfigJson); } catch { cfg = null; }
  const off = cfg?.offset_xyz;
  if (!Array.isArray(off) || off.length !== 3 || !off.every(Number.isFinite)) throw new Error('map_config.json has no offset_xyz.');
  const cameras = {};
  for (const l of lines(camerasTxt)) {
    const [id, model, ...v] = l.trim().split(/\s+/);
    const n = v.map(Number);
    if (model === 'PINHOLE' && n.length === 6 && n.every(Number.isFinite)) cameras[id] = { w: n[0], h: n[1], fx: n[2], fy: n[3], cx: n[4], cy: n[5] };
    else if (model === 'SIMPLE_PINHOLE' && n.length === 5 && n.every(Number.isFinite)) cameras[id] = { w: n[0], h: n[1], fx: n[2], fy: n[2], cx: n[3], cy: n[4] };
    else throw new Error(`cameras.txt: camera ${id} is ${model}; only pinhole cameras (Lixel Studio's perspective folder) are supported.`);
  }
  const photos = [];
  const seen = new Set();
  for (const l of lines(imagesTxt)) {
    const t = l.trim().split(/\s+/);
    // A pose line: id, 7 numbers, camera id, name (10 fields); the observation lines after it are triples of numbers.
    if (t.length !== 10) continue;
    const [qw, qx, qy, qz, tx, ty, tz] = t.slice(1, 8).map(Number);
    const cam = t[8], name = t[9];
    if (![qw, qx, qy, qz, tx, ty, tz].every(Number.isFinite)) continue;
    if (!NAME.test(name)) throw new Error(`images.txt: photo name ${name} is not camera_k/file.jpg.`);
    if (!cameras[cam]) throw new Error(`images.txt: ${name} uses camera ${cam}, which cameras.txt does not list.`);
    if (seen.has(name)) continue;
    seen.add(name);
    // Centre C = -Rᵀ t, R from the unit quaternion.
    const R = [
      [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw)],
      [2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw)],
      [2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy)],
    ];
    const tv = [tx, ty, tz];
    const p = [0, 1, 2].map((k) => -(R[0][k] * tv[0] + R[1][k] * tv[1] + R[2][k] * tv[2]) + off[k]);
    photos.push({ name, cam, p, q: [qw, qx, qy, qz] });
  }
  if (!photos.length) throw new Error('images.txt has no photos.');
  return { cameras, photos };
}

/**
 * The factory calibration of the Lixel K1's two fisheyes (Kannala-Brandt "kb4": θd = θ(1 + k1θ² + k2θ⁴ + k3θ⁶ + k4θ⁸),
 * pixel = f·θd·(x, y)/r + c), for its 4000 × 3000 photos. Lixel Studio's result folder does not carry it: these are
 * the values of the one K1 this team scans with, read from one of its raw scans (the .xbin's /config_file,
 * camera.yaml). Every K1 is calibrated on its own: photos from another K1, or from this one after a service, may sit
 * slightly off the cloud; read camera.yaml from one of that scanner's raw scans again and put its values here
 * (docs/INSTALL.md, "Scanner photos: lens calibration"). The viewer scales them to the size the photos have.
 */
export const K1_FISHEYE = {
  camera_0: { model: 'kb4', w: 4000, h: 3000, fx: 962.0436733612783, fy: 958.7598404896768, cx: 1977.012030966214, cy: 1492.807343151674,
    k: [-0.0260151688478385, -0.002872397167490411, -0.002549396616474496, 0.0007383637425137405] },
  camera_1: { model: 'kb4', w: 4000, h: 3000, fx: 961.277262328091, fy: 958.1160554414611, cx: 1979.857676973834, cy: 1495.480841342705,
    k: [-0.03137825659041274, 0.0002932358101860736, -0.001846269922709759, 9.404402366972312e-05] },
};

/**
 * Lixel Studio's img_traj.csv (one line per fisheye photo: time, camera_k/time.jpg, centre TX TY TZ in the project's
 * coordinates, rotation camera → world QX QY QZ QW) → the same index as parsePhotoIndex, cameras being K1_FISHEYE.
 */
export function parseFisheyeIndex(trajCsv) {
  const photos = [];
  const seen = new Set();
  for (const l of lines(trajCsv)) {
    const t = l.trim().split(/\s+/);
    if (t.length !== 9) continue;
    const name = t[1];
    const v = t.slice(2).map(Number);
    if (!v.every(Number.isFinite)) continue;
    if (!NAME.test(name)) throw new Error(`img_traj.csv: photo name ${name} is not camera_k/file.jpg.`);
    const cam = name.split('/')[0];
    if (!K1_FISHEYE[cam]) throw new Error(`img_traj.csv: ${name} is from ${cam}; the K1 has camera_0 and camera_1.`);
    if (seen.has(name)) continue;
    seen.add(name);
    const [x, y, z, qx, qy, qz, qw] = v;
    // World → camera is the inverse (conjugate) of the camera → world rotation.
    photos.push({ name, cam, p: [x, y, z], q: [qw, -qx, -qy, -qz] });
  }
  if (!photos.length) throw new Error('img_traj.csv has no photos.');
  return { cameras: K1_FISHEYE, photos };
}
