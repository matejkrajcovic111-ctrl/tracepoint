// Test-only: write octree nodes the way PotreeConverter 2.1.2 does with --encoding BROTLI, so the readers can be
// tested without the converter. Columns per attribute; position and rgb as 3-axis Morton codes; position + 1.
import zlib from 'node:zlib';

/** Spread the bits of v (up to 16) to every third bit (BigInt). */
function spread(v) {
  let r = 0n;
  for (let i = 0n; i < 16n; i++) if ((v >> i) & 1n) r |= 1n << (3n * i);
  return r;
}

/** Morton code of three 16-bit values (BigInt, 48 bits). */
export function morton3(x, y, z) {
  return spread(BigInt(x)) | (spread(BigInt(y)) << 1n) | (spread(BigInt(z)) << 2n);
}

/**
 * The decompressed column bytes for DEFAULT records (attributes [{name, size}], records sum(size) bytes each).
 * Position: words 0–1 = Morton code of the high 16 bits of x, y, z; words 2–3 = of the low 16 bits (as found on
 * real PotreeConverter output). rgb: words 0–1 = Morton code of the three 16-bit channels.
 */
export function brotliColumns(records, attributes, numPoints) {
  const bpp = attributes.reduce((s, a) => s + a.size, 0);
  const parts = [];
  let off = 0;
  for (const a of attributes) {
    if (a.name === 'position') {
      const b = Buffer.alloc(16 * numPoints);
      for (let i = 0; i < numPoints; i++) {
        const p = i * bpp + off;
        const [x, y, z] = [0, 4, 8].map((o) => (records.readInt32LE(p + o) + 1) >>> 0);
        const lo = morton3(x & 0xffff, y & 0xffff, z & 0xffff), hi = morton3(x >>> 16, y >>> 16, z >>> 16);
        b.writeBigUInt64LE(hi, 16 * i);
        b.writeBigUInt64LE(lo, 16 * i + 8);
      }
      parts.push(b);
    } else if (a.name === 'rgb') {
      const b = Buffer.alloc(8 * numPoints);
      for (let i = 0; i < numPoints; i++) {
        const p = i * bpp + off;
        b.writeBigUInt64LE(morton3(records.readUInt16LE(p), records.readUInt16LE(p + 2), records.readUInt16LE(p + 4)), 8 * i);
      }
      parts.push(b);
    } else {
      const b = Buffer.alloc(a.size * numPoints);
      for (let i = 0; i < numPoints; i++) records.copy(b, a.size * i, i * bpp + off, i * bpp + off + a.size);
      parts.push(b);
    }
    off += a.size;
  }
  return Buffer.concat(parts);
}

/** One compressed BROTLI node for DEFAULT records. */
export function encodeBrotliNode(records, attributes, numPoints) {
  return zlib.brotliCompressSync(brotliColumns(records, attributes, numPoints));
}
