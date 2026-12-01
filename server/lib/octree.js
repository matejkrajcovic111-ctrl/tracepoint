// Reading PotreeConverter 2 octrees (metadata.json, hierarchy.bin, octree.bin) on the server. Both encodings:
// DEFAULT (raw records) and BROTLI (compressed nodes, turned back into the same records by shared/potree-brotli.js).
// Every point of the source is stored exactly once, in one node, so walking all nodes gives back the full cloud.
// Used by cleaning (clean.js) and, later, by cutting work areas.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { brotliToRecords } from '../../shared/potree-brotli.js';

const NODE_BYTES = 22;
const ENCODINGS = new Set(['DEFAULT', 'BROTLI']);
const brotliDecompress = promisify(zlib.brotliDecompress);

/** Byte layout of one point record: attribute name → { offset, size, type, numElements, elementSize }. */
export function pointLayout(metadata) {
  const layout = {};
  let offset = 0;
  for (const a of metadata.attributes || []) {
    layout[a.name] = { offset, size: a.size, type: a.type, numElements: a.numElements, elementSize: a.elementSize };
    offset += a.size;
  }
  return { attributes: layout, bytesPerPoint: offset };
}

/** The box of child c (0..7) of an octree node: bit 2 = upper x half, bit 1 = upper y, bit 0 = upper z (Potree 2). */
export function childBox(b, c) {
  const h = [0, 1, 2].map((k) => (b.max[k] - b.min[k]) / 2);
  const min = [b.min[0] + ((c >> 2) & 1) * h[0], b.min[1] + ((c >> 1) & 1) * h[1], b.min[2] + (c & 1) * h[2]];
  return { min, max: min.map((v, k) => v + h[k]) };
}

/**
 * Parse one hierarchy chunk; returns its data nodes and the proxy chunks it points to. With the box of the chunk's
 * root, every node and proxy gets its own box (null without).
 */
export function parseHierarchyChunk(buf, rootBox = null) {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const count = Math.floor(buf.byteLength / NODE_BYTES);
  const nodes = [];
  const proxies = [];
  // Records come breadth-first: record 0 is the chunk's root, children follow in child-mask order.
  // A child placeholder is "taken" by the next record; we only need data nodes and proxies, not the tree.
  let slots = 1; // records known to exist so far (root)
  const boxes = [rootBox]; // record i has boxes[i]: children are pushed in the same order as their records follow
  for (let i = 0; i < count && i < slots; i++) {
    const o = i * NODE_BYTES;
    const type = view.getUint8(o);
    const childMask = view.getUint8(o + 1);
    const numPoints = view.getUint32(o + 2, true);
    const byteOffset = Number(view.getBigInt64(o + 6, true));
    const byteSize = Number(view.getBigInt64(o + 14, true));
    if (type === 2 && i > 0) { // proxy: its subtree (itself included) lives in another chunk
      proxies.push({ offset: byteOffset, size: byteSize, box: boxes[i] ?? null });
      continue;
    }
    if (numPoints > 0) nodes.push({ byteOffset, byteSize, numPoints, box: boxes[i] ?? null });
    if (type === 2) continue;
    for (let c = 0; c < 8; c++) {
      if (!(childMask & (1 << c))) continue;
      slots++;
      boxes.push(boxes[i] ? childBox(boxes[i], c) : null);
    }
  }
  return { nodes, proxies };
}

/**
 * All nodes with points: [{ byteOffset, byteSize, numPoints, box }], in file order. With touches(min, max), nodes
 * (and whole hierarchy chunks) whose box does not touch are left out; an octree without a bounding box is read whole.
 */
export async function readNodes(dir, metadata, touches = null) {
  const fh = await fsp.open(path.join(dir, 'hierarchy.bin'), 'r');
  try {
    const nodes = [];
    const bb = metadata.boundingBox;
    const rootBox = bb?.min && bb?.max ? { min: bb.min, max: bb.max } : null;
    const wanted = (x) => !touches || !x.box || touches(x.box.min, x.box.max);
    const queue = [{ offset: 0, size: metadata.hierarchy.firstChunkSize, box: rootBox }];
    while (queue.length) {
      const { offset, size, box } = queue.shift();
      const buf = await readFully(fh, Buffer.alloc(size), size, offset);
      const chunk = parseHierarchyChunk(buf, box);
      nodes.push(...chunk.nodes.filter(wanted));
      queue.push(...chunk.proxies.filter(wanted));
    }
    nodes.sort((a, b) => a.byteOffset - b.byteOffset);
    return nodes;
  } finally {
    await fh.close();
  }
}

/**
 * Read exactly `size` bytes at `position`. A single read() may return fewer bytes than asked for (large files,
 * network or loaded disks); a short read must never leave uninitialised memory in the result.
 */
export async function readFully(fh, buf, size, position) {
  let done = 0;
  while (done < size) {
    const { bytesRead } = await fh.read(buf, done, size - done, position + done);
    if (bytesRead === 0) throw new Error(`Unexpected end of file at byte ${position + done} (wanted ${size} bytes at ${position})`);
    done += bytesRead;
  }
  return buf;
}

export async function readMetadata(dir) {
  const meta = JSON.parse(await fsp.readFile(path.join(dir, 'metadata.json'), 'utf8'));
  if (meta.encoding && !ENCODINGS.has(meta.encoding)) {
    throw new Error(`Octree encoding ${meta.encoding} is not supported.`);
  }
  return meta;
}

/**
 * Walk all points: calls onNode(buffer, numPoints) once per node with the raw records (bytesPerPoint each).
 * Positions are int32 x, y, z; real coordinate = int * metadata.scale + metadata.offset.
 */
/** Every node with points (those touching, with touches), in file order; progress is (fraction, bytes, total bytes). */
/** With choose(nodes), only the nodes it returns are read, in its order (thumbnails read the coarse levels). */
export async function forEachNode(dir, metadata, onNode, onProgress = () => {}, touches = null, choose = (n) => n, decompress = brotliDecompress) {
  const nodes = choose(await readNodes(dir, metadata, touches));
  const { bytesPerPoint } = pointLayout(metadata);
  const brotli = metadata.encoding === 'BROTLI';
  const total = nodes.reduce((s, n) => s + n.byteSize, 0) || 1;
  const fh = await fsp.open(path.join(dir, 'octree.bin'), 'r');
  let done = 0;
  try {
    for (const n of nodes) {
      let buf;
      if (brotli) {
        const packed = await readFully(fh, Buffer.allocUnsafe(n.byteSize), n.byteSize, n.byteOffset);
        let raw;
        try { raw = await decompress(packed); } catch {
          throw new Error(`Octree node at byte ${n.byteOffset} could not be decompressed`);
        }
        const recs = brotliToRecords(raw, metadata.attributes, n.numPoints);
        buf = Buffer.from(recs.buffer, recs.byteOffset, recs.byteLength);
      } else {
        if (n.byteSize !== n.numPoints * bytesPerPoint) {
          throw new Error(`Octree node at byte ${n.byteOffset} has ${n.byteSize} bytes for ${n.numPoints} points`);
        }
        buf = await readFully(fh, Buffer.allocUnsafe(n.byteSize), n.byteSize, n.byteOffset);
      }
      await onNode(buf, n.numPoints);
      done += n.byteSize;
      onProgress(done / total, done, total);
    }
  } finally {
    await fh.close();
  }
  return nodes.length;
}
