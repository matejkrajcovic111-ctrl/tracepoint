// Project thumbnails for the start page: the project's clouds seen from above (north up), drawn on the server from
// the octrees' coarse levels and kept next to the project until its scans change. No GPU, no image library: the
// top view is a small raster (highest point per pixel wins) written as a PNG with zlib.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { forEachNode, pointLayout, readMetadata } from './octree.js';

/** RGBA (width * height * 4 bytes) → PNG file bytes (8-bit RGBA, no filtering). */
export function encodePng(width, height, rgba) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8 bits, RGBA
  const row = width * 4;
  const raw = Buffer.alloc((row + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * row, row).copy(raw, y * (row + 1) + 1);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A top view of the box min..max (x east, y north), at most maxW x maxH pixels, square pixels. */
export class TopView {
  constructor({ min, max }, maxW, maxH) {
    this.min = min; this.max = max;
    const dx = Math.max(max[0] - min[0], 1e-6), dy = Math.max(max[1] - min[1], 1e-6);
    this.scale = Math.min(maxW / dx, maxH / dy);
    this.width = Math.max(1, Math.min(maxW, Math.round(dx * this.scale)));
    this.height = Math.max(1, Math.min(maxH, Math.round(dy * this.scale)));
    const n = this.width * this.height;
    this.z = new Float64Array(n).fill(-Infinity);
    this.rgb = new Uint16Array(n * 3);
    this.colorMax = 0;
  }

  /** One point; r, g, b as stored (8- or 16-bit, decided over the whole picture). */
  add(x, y, z, r, g, b) {
    const px = Math.min(this.width - 1, Math.max(0, Math.floor((x - this.min[0]) * this.scale)));
    const py = Math.min(this.height - 1, Math.max(0, Math.floor((this.max[1] - y) * this.scale)));
    const i = py * this.width + px;
    if (z <= this.z[i]) return;
    this.z[i] = z;
    this.rgb[3 * i] = r; this.rgb[3 * i + 1] = g; this.rgb[3 * i + 2] = b;
    if (r > this.colorMax) this.colorMax = r;
    if (g > this.colorMax) this.colorMax = g;
    if (b > this.colorMax) this.colorMax = b;
  }

  /** The picture: { width, height, rgba }. Clouds without colour are shaded by height. */
  finish() {
    const { width: w, height: h, z } = this;
    const n = w * h;
    const rgba = Buffer.alloc(n * 4);
    const div = this.colorMax > 255 ? 257 : 1;
    let zMin = Infinity, zMax = -Infinity;
    for (let i = 0; i < n; i++) if (z[i] > -Infinity) { zMin = Math.min(zMin, z[i]); zMax = Math.max(zMax, z[i]); }
    const byHeight = this.colorMax === 0;
    for (let i = 0; i < n; i++) {
      if (z[i] === -Infinity) continue;
      const c = byHeight ? heightColor((z[i] - zMin) / Math.max(1e-9, zMax - zMin))
        : [this.rgb[3 * i] / div, this.rgb[3 * i + 1] / div, this.rgb[3 * i + 2] / div];
      rgba[4 * i] = Math.round(c[0]); rgba[4 * i + 1] = Math.round(c[1]); rgba[4 * i + 2] = Math.round(c[2]); rgba[4 * i + 3] = 255;
    }
    // Close one-pixel gaps between points: an empty pixel with at least two drawn neighbours takes their average.
    const out = Buffer.from(rgba);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (rgba[4 * i + 3]) continue;
      let k = 0; const s = [0, 0, 0];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if ((dx || dy) && xx >= 0 && yy >= 0 && xx < w && yy < h && rgba[4 * (yy * w + xx) + 3]) {
          const j = 4 * (yy * w + xx); s[0] += rgba[j]; s[1] += rgba[j + 1]; s[2] += rgba[j + 2]; k++;
        }
      }
      if (k >= 2) { out[4 * i] = Math.round(s[0] / k); out[4 * i + 1] = Math.round(s[1] / k); out[4 * i + 2] = Math.round(s[2] / k); out[4 * i + 3] = 255; }
    }
    return { width: w, height: h, rgba: out };
  }
}

/** Low → high: blue, green, yellow, red. */
function heightColor(t) {
  const stops = [[49, 54, 149], [26, 152, 80], [254, 224, 139], [215, 48, 39]];
  const f = Math.min(0.999, Math.max(0, t)) * (stops.length - 1), i = Math.floor(f), u = f - i;
  return stops[i].map((v, k) => v + (stops[i + 1][k] - v) * u);
}

/** The biggest (coarsest) nodes first, until maxPoints are reached; at least one node. */
export function coarseFirst(nodes, maxPoints) {
  const size = (n) => (n.box ? n.box.max[0] - n.box.min[0] : Infinity);
  const sorted = [...nodes].sort((a, b) => size(b) - size(a));
  const out = [];
  let sum = 0;
  for (const n of sorted) {
    if (out.length && sum >= maxPoints) break;
    out.push(n); sum += n.numPoints;
  }
  return out;
}

/** The thumbnail's version: the ready scans and their conversion times; null without scans. */
export function thumbKey(scans) {
  if (!scans.length) return null;
  const s = [...scans].sort((a, b) => a.id - b.id).map((x) => `${x.id}:${x.converted_at ?? ''}`).join(',');
  return crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
}

/** The extent of an octree's points (x, y): the position attribute's range, else the bounding box. */
function extentOf(meta) {
  const pos = (meta.attributes || []).find((a) => a.name === 'position');
  const src = pos?.min && pos?.max ? pos : meta.boundingBox;
  return { min: src.min, max: src.max };
}

/** PNG of the clouds in dirs seen from above, or null without clouds. */
/** marks: Float64Arrays of x, y pairs drawn as red dots over a darkened picture (the noise preview map). */
export async function projectThumbnail(dirs, { maxW = 560, maxH = 220, maxPoints = 400_000, marks = null } = {}) {
  if (!dirs.length) return null;
  const metas = await Promise.all(dirs.map((d) => readMetadata(d)));
  const ext = metas.map(extentOf);
  const min = [Math.min(...ext.map((e) => e.min[0])), Math.min(...ext.map((e) => e.min[1]))];
  const max = [Math.max(...ext.map((e) => e.max[0])), Math.max(...ext.map((e) => e.max[1]))];
  // A long thin cloud still gets a picture with some height (and width).
  const span = Math.max(max[0] - min[0], max[1] - min[1], 1);
  for (const k of [0, 1]) {
    const pad = Math.max(0, span / 8 - (max[k] - min[k])) / 2;
    min[k] -= pad; max[k] += pad;
  }
  const view = new TopView({ min, max }, maxW, maxH);
  const perScan = Math.max(1, Math.floor(maxPoints / dirs.length));
  for (let s = 0; s < dirs.length; s++) {
    const meta = metas[s];
    const { attributes, bytesPerPoint } = pointLayout(meta);
    const pos = attributes.position.offset;
    const rgb = attributes.rgb?.offset;
    const [sx, sy, sz] = meta.scale, [ox, oy, oz] = meta.offset;
    await forEachNode(dirs[s], meta, (buf, n) => {
      for (let i = 0, o = 0; i < n; i++, o += bytesPerPoint) {
        view.add(buf.readInt32LE(o + pos) * sx + ox, buf.readInt32LE(o + pos + 4) * sy + oy, buf.readInt32LE(o + pos + 8) * sz + oz,
          rgb === undefined ? 0 : buf.readUInt16LE(o + rgb), rgb === undefined ? 0 : buf.readUInt16LE(o + rgb + 2),
          rgb === undefined ? 0 : buf.readUInt16LE(o + rgb + 4));
      }
    }, () => {}, null, (nodes) => coarseFirst(nodes, perScan));
  }
  const img = view.finish();
  if (marks) drawMarks(view, img, marks);
  return encodePng(img.width, img.height, img.rgba);
}

/** Darken the picture, then a red dot (3 × 3 pixels) for every mark. */
function drawMarks(view, img, marks) {
  const { width: w, height: h, rgba } = img;
  for (let i = 0; i < rgba.length; i += 4) {
    if (!rgba[i + 3]) { rgba[i] = rgba[i + 1] = rgba[i + 2] = 18; rgba[i + 3] = 255; continue; }
    rgba[i] = rgba[i] * 0.4; rgba[i + 1] = rgba[i + 1] * 0.4; rgba[i + 2] = rgba[i + 2] * 0.4;
  }
  for (const xy of marks) {
    for (let k = 0; k + 1 < xy.length; k += 2) {
      const px = Math.floor((xy[k] - view.min[0]) * view.scale), py = Math.floor((view.max[1] - xy[k + 1]) * view.scale);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = px + dx, y = py + dy;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const j = 4 * (y * w + x);
        rgba[j] = 255; rgba[j + 1] = 45; rgba[j + 2] = 45; rgba[j + 3] = 255;
      }
    }
  }
}

/**
 * Thumbnails kept in the project folder (thumbnail.png + thumbnail.key), drawn again when the key changes. One
 * drawing at a time, so a start page with many projects does not stall the server.
 */
export function createThumbnails() {
  let chain = Promise.resolve();
  const pending = new Map();
  return {
    /** The PNG file for the project, drawn if missing or stale; null when there is nothing to draw. */
    async file(projectDir, key, dirs) {
      if (!key) return null;
      const png = path.join(projectDir, 'thumbnail.png'), keyFile = path.join(projectDir, 'thumbnail.key');
      const current = await fsp.readFile(keyFile, 'utf8').catch(() => '');
      if (current === key && fs.existsSync(png)) return png;
      const id = `${projectDir}|${key}`;
      if (!pending.has(id)) {
        const job = chain.then(async () => {
          const bytes = await projectThumbnail(dirs);
          if (!bytes) return null;
          await fsp.mkdir(projectDir, { recursive: true });
          await fsp.writeFile(png + '.tmp', bytes);
          await fsp.rename(png + '.tmp', png);
          await fsp.writeFile(keyFile, key);
          return png;
        }).finally(() => pending.delete(id));
        chain = job.catch(() => {});
        pending.set(id, job);
      }
      return pending.get(id);
    },
  };
}
