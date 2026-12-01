// PotreeConverter 2.1.2 BROTLI nodes, decompressed, back to DEFAULT point records. Plain JS without Node APIs:
// the server (octree.js) and the viewer's decoder worker both use it.
//
// A decompressed node holds the attributes one after another, each for all points (columns):
// - position: 16 bytes per point, four little-endian uint32 words. Words 2–3 are the Morton code (x, y, z
//   interleaved bit by bit, 48 bits) of the low 16 bits of each axis, words 0–1 that of the high 16 bits.
//   The stored value is one more than the DEFAULT int32 (checked on a real 94 M point scan).
// - rgb: 8 bytes per point, words 0–1 = the Morton code of the three 16-bit channels.
// - everything else: its own size per point, unchanged.

// 12 interleaved bits -> the 4 bits of axis 0 (bits 0, 3, 6, 9).
const TABLE = new Uint8Array(4096);
for (let v = 0; v < 4096; v++) {
  let r = 0;
  for (let j = 0; j < 4; j++) r |= ((v >>> (3 * j)) & 1) << j;
  TABLE[v] = r;
}
/** The 8 bits of axis 0 in a 24-bit interleaved word. */
const axis8 = (v) => TABLE[v & 0xfff] | (TABLE[(v >>> 12) & 0xfff] << 4);
/** The 16 bits of axis k (0..2) in a 48-bit Morton code given as two uint32 words (lo, hi). */
const axis16 = (lo, hi, k) => axis8((lo & 0xffffff) >>> k) | (axis8((((lo >>> 24) | (hi << 8)) & 0xffffff) >>> k) << 8);

/**
 * @param {Uint8Array} bytes decompressed node
 * @param {{name: string, size: number}[]} attributes in metadata.json order
 * @param {number} numPoints
 * @returns {Uint8Array} DEFAULT records, sum(size) bytes per point
 */
export function brotliToRecords(bytes, attributes, numPoints) {
  const bpp = attributes.reduce((s, a) => s + a.size, 0);
  const need = attributes.reduce((s, a) => s + (a.name === 'position' ? 16 : a.name === 'rgb' ? 8 : a.size), 0) * numPoints;
  if (bytes.byteLength !== need) throw new Error(`Octree node has ${bytes.byteLength} bytes for ${numPoints} points`);
  const src = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Uint8Array(bpp * numPoints);
  const dst = new DataView(out.buffer);
  let X = 0, off = 0;
  for (const a of attributes) {
    if (a.name === 'position') {
      for (let i = 0, p = off; i < numPoints; i++, p += bpp, X += 16) {
        const h0 = src.getUint32(X, true), h1 = src.getUint32(X + 4, true);
        const l0 = src.getUint32(X + 8, true), l1 = src.getUint32(X + 12, true);
        for (let k = 0; k < 3; k++) {
          const v = (axis16(l0, l1, k) | (axis16(h0, h1, k) << 16)) - 1;
          dst.setInt32(p + 4 * k, v, true);
        }
      }
    } else if (a.name === 'rgb') {
      for (let i = 0, p = off; i < numPoints; i++, p += bpp, X += 8) {
        const w0 = src.getUint32(X, true), w1 = src.getUint32(X + 4, true);
        for (let k = 0; k < 3; k++) dst.setUint16(p + 2 * k, axis16(w0, w1, k), true);
      }
    } else {
      for (let i = 0, p = off; i < numPoints; i++, p += bpp, X += a.size) out.set(bytes.subarray(X, X + a.size), p);
    }
    off += a.size;
  }
  return out;
}
