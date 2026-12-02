// Writing LAS 1.2 files from Potree octree point records, losslessly: the LAS scale and offset are the octree's,
// so the stored integers are copied unchanged. Point format 0-3 is chosen from the attributes present
// (GPS time → +1, RGB → +2). Attributes LAS 1.2 cannot hold (extra bytes) are dropped.
import fsp from 'node:fs/promises';
import { pointLayout } from './octree.js';

const HEADER = 227;
const RECORD = { 0: 20, 1: 28, 2: 26, 3: 34 };

export function lasFormatFor(metadata) {
  const names = new Set((metadata.attributes || []).map((a) => a.name));
  return (names.has('gps-time') ? 1 : 0) + (names.has('rgb') ? 2 : 0);
}

/** Copies octree point records into LAS records. Create, write(records…), then close(). */
export class LasWriter {
  /** flipXY: x and y written negated (positive S-JTSK turned, shared/jtsk.js); lossless, the offset turns too. */
  static async create(file, metadata, { flipXY = false } = {}) {
    const w = new LasWriter(metadata);
    w.flipXY = flipXY;
    w.fh = await fsp.open(file, 'w');
    await w.fh.write(Buffer.alloc(HEADER), 0, HEADER, 0); // header written for real on close()
    return w;
  }

  constructor(metadata) {
    this.meta = metadata;
    this.format = lasFormatFor(metadata);
    this.recordLength = RECORD[this.format];
    this.layout = pointLayout(metadata);
    this.count = 0;
    this.byReturn = [0, 0, 0, 0, 0];
    this.min = [Infinity, Infinity, Infinity];
    this.max = [-Infinity, -Infinity, -Infinity];
    this.position = HEADER;
  }

  /**
   * Append the points of `src` (octree records) whose index passes `keep(i)`; returns how many were written.
   * classOf(i, current): the point's new class (0-31), when classifying.
   * source: another scan's metadata, when merging scans into one file: its records are read with its own layout and
   * its coordinates re-quantised into this file's scale and offset (unchanged when they are the same).
   */
  async write(src, numPoints, keep = () => true, classOf = null, source = null) {
    const layout = source ? pointLayout(source) : this.layout;
    const a = layout.attributes, bpp = layout.bytesPerPoint, rl = this.recordLength, fmt = this.format;
    const S = this.meta.scale, Of = this.meta.offset;
    const same = !source || [0, 1, 2].every((k) => source.scale[k] === S[k] && source.offset[k] === Of[k]);
    const conv = same ? null : [0, 1, 2].map((k) => [source.scale[k] / S[k], (source.offset[k] - Of[k]) / S[k]]);
    const out = Buffer.alloc(numPoints * rl);
    const at = (name) => a[name]?.offset ?? -1;
    const pos = at('position'), inten = at('intensity'), rn = at('return number'), nr = at('number of returns');
    const cls = at('classification'), sar = at('scan angle rank'), ud = at('user data'), psid = at('point source id');
    const gps = at('gps-time'), rgb = at('rgb');
    const flip = this.flipXY === true;
    let n = 0;
    for (let i = 0; i < numPoints; i++) {
      if (!keep(i)) continue;
      const s = i * bpp, d = n * rl;
      for (let k = 0; k < 3; k++) {
        let v = src.readInt32LE(s + pos + 4 * k);
        if (conv) v = Math.round(v * conv[k][0] + conv[k][1]);
        if (flip && k < 2) v = -v;
        out.writeInt32LE(v, d + 4 * k);
        if (v < this.min[k]) this.min[k] = v;
        if (v > this.max[k]) this.max[k] = v;
      }
      if (inten >= 0) out.writeUInt16LE(src.readUInt16LE(s + inten), d + 12);
      const r = rn >= 0 ? src[s + rn] & 7 : 1;
      out[d + 14] = r | ((nr >= 0 ? src[s + nr] & 7 : 1) << 3);
      if (r >= 1 && r <= 5) this.byReturn[r - 1]++;
      if (classOf) out[d + 15] = classOf(i, cls >= 0 ? src[s + cls] & 31 : 0) & 31;
      else if (cls >= 0) out[d + 15] = src[s + cls];
      if (sar >= 0) out[d + 16] = src[s + sar];
      if (ud >= 0) out[d + 17] = src[s + ud];
      if (psid >= 0) out.writeUInt16LE(src.readUInt16LE(s + psid), d + 18);
      if ((fmt === 1 || fmt === 3) && gps >= 0) src.copy(out, d + 20, s + gps, s + gps + 8);
      if (fmt === 2 && rgb >= 0) src.copy(out, d + 20, s + rgb, s + rgb + 6);
      if (fmt === 3 && rgb >= 0) src.copy(out, d + 28, s + rgb, s + rgb + 6);
      n++;
    }
    if (n) {
      await this.fh.write(out, 0, n * rl, this.position);
      this.position += n * rl;
      this.count += n;
    }
    return n;
  }

  async close() {
    const h = Buffer.alloc(HEADER);
    h.write('LASF', 0, 'ascii');
    h[24] = 1; h[25] = 2;
    h.write('tracepoint', 26, 'ascii');
    h.write('tracepoint clean', 58, 'ascii');
    const now = new Date();
    const day = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 86400000);
    h.writeUInt16LE(day, 90);
    h.writeUInt16LE(now.getFullYear(), 92);
    h.writeUInt16LE(HEADER, 94);
    h.writeUInt32LE(HEADER, 96);
    h.writeUInt32LE(0, 100);
    h[104] = this.format;
    h.writeUInt16LE(this.recordLength, 105);
    h.writeUInt32LE(this.count, 107);
    this.byReturn.forEach((c, i) => h.writeUInt32LE(c, 111 + 4 * i));
    const { scale } = this.meta;
    const offset = this.meta.offset.map((o, k) => (this.flipXY && k < 2 ? -o : o));
    for (let k = 0; k < 3; k++) {
      h.writeDoubleLE(scale[k], 131 + 8 * k);
      h.writeDoubleLE(offset[k], 155 + 8 * k);
      const lo = this.count ? this.min[k] * scale[k] + offset[k] : 0;
      const hi = this.count ? this.max[k] * scale[k] + offset[k] : 0;
      h.writeDoubleLE(hi, 179 + 16 * k);
      h.writeDoubleLE(lo, 187 + 16 * k);
    }
    await this.fh.write(h, 0, HEADER, 0);
    await this.fh.close();
    return this.count;
  }
}
