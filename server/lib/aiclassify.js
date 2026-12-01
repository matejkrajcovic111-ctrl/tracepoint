// Classification by the AI service: a point-cloud network (Point Transformer V3, street model) running on a computer
// with a graphics card (tools/classify/service.py), reached at TP_CLASSIFY_URL. The scan goes in square tiles with a
// margin (the network needs the surroundings of a point); every point is written once, with the class its own tile got.
// The ground comes from our ground finder (ground.js), which is more reliable on the ground than a network trained on
// other scanners: points on the ground surface are ground (road markings stay road markings), and above it the AI
// names what stands there; what it calls ground up there is left unassigned. "Natural" is split into low, medium and
// high vegetation by the height above the ground surface.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { CLASS } from './classes.js';
import { GroundModel } from './ground.js';
import { LasWriter } from './las.js';
import { forEachNode, pointLayout, readMetadata } from './octree.js';

/** The model's class names (as the service names them) → LAS codes; "natural" is split by height. */
const TO_LAS = {
  ground: CLASS.ground, 'road marking': CLASS.roadMarking, building: CLASS.building, 'utility line': CLASS.wire,
  pole: CLASS.pole, car: CLASS.vehicle, fence: CLASS.fence, bollard: CLASS.bollard, 'trash can': CLASS.trashCan,
  pedestrian: CLASS.pedestrian, natural: null,
};
/** LAS code → the name used in the log and the counts. */
const NAME_OF = Object.fromEntries(Object.entries(CLASS).map(([k, v]) => [v, k.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`)]));
const NOT_RUNNING = 'The classification service is not running. Start it on the computer with the graphics card (start-classify).';

/** { ok, gpu, model, … } from the service, or { ok: false, error }. */
export async function serviceHealth(url, fetchImpl = fetch) {
  try {
    const r = await fetchImpl(`${url}/health`, { signal: AbortSignal.timeout(3000) });
    const h = await r.json();
    return h.ok ? h : { ok: false, error: h.error || NOT_RUNNING };
  } catch {
    return { ok: false, error: NOT_RUNNING };
  }
}

/** POST one tile; the class of every point, or a clear error. */
async function segmentTile(url, xyz, rgb, fetchImpl) {
  const count = xyz.length / 3;
  const head = Buffer.alloc(4);
  head.writeUInt32LE(count);
  let res;
  try {
    res = await fetchImpl(`${url}/segment`, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' },
      body: Buffer.concat([head, Buffer.from(xyz.buffer, xyz.byteOffset, xyz.byteLength), Buffer.from(rgb.buffer, rgb.byteOffset, rgb.byteLength)]),
    });
  } catch { throw new Error(NOT_RUNNING); }
  if (!res.ok) {
    const text = await res.text();
    let msg = text;
    try { msg = JSON.parse(text).error ?? text; } catch { /* not JSON */ }
    throw new Error(`The classification service failed: ${String(msg).slice(0, 200)}`);
  }
  const labels = new Uint8Array(await res.arrayBuffer());
  if (labels.length !== count) throw new Error(`The classification service answered ${labels.length} classes for ${count} points.`);
  return labels;
}

// A point in a tile file: float32 x, y, z (tile coordinates), uint8 r, g, b, int32 its index in the scan when the
// tile is its own (-1 when it is there only as the surroundings of a neighbour's point).
const REC = 19;
const GRID = 0.05; // m, the street model's grid

/**
 * Write the scan to a LAS file with the classes the service gives. { kept, total, counts: { building: n, … } }.
 * tile, margin in metres; onProgress(0…1), throwing from it stops. The scan is read twice: once to sort the points
 * into tile files beside `out` (and for the ground surface), once to write them with their classes.
 */
export async function classifyAiToLas({ dir, out, url, tile = 40, margin = 8, onProgress = () => {}, fetchImpl = fetch }) {
  const health = await serviceHealth(url, fetchImpl);
  if (!health.ok) throw new Error(health.error);
  const names = health.model?.classes;
  if (!Array.isArray(names) || !names.length) throw new Error('The classification service has no model loaded.');
  const unknown = names.filter((n) => !Object.hasOwn(TO_LAS, n));
  if (unknown.length) throw new Error(`The classification service's model has classes tracepoint does not know: ${unknown.join(', ')}`);
  const meta = await readMetadata(dir);
  const { attributes, bytesPerPoint } = pointLayout(meta);
  const pos = attributes.position.offset, rgbAt = attributes.rgb?.offset ?? -1;
  const [sx, sy, sz] = meta.scale, [ox, oy, oz] = meta.offset;
  const range = meta.attributes.find((a) => a.name === 'position');
  const min = range?.min ?? meta.boundingBox.min, max = range?.max ?? meta.boundingBox.max;
  // Colours stored 0-65535 (most scanners) or 0-255.
  const rgbMax = Math.max(...(meta.attributes.find((a) => a.name === 'rgb')?.max ?? [65535]));
  const rgbShift = rgbMax > 255 ? 8 : 0;
  const nx = Math.max(1, Math.ceil((max[0] - min[0]) / tile)), ny = Math.max(1, Math.ceil((max[1] - min[1]) / tile));
  const tileOf = (v, k, n) => Math.min(n - 1, Math.max(0, Math.floor((v - min[k]) / tile)));
  const xyzAt = (buf, o) => [buf.readInt32LE(o + pos) * sx + ox, buf.readInt32LE(o + pos + 4) * sy + oy, buf.readInt32LE(o + pos + 8) * sz + oz];
  const tmp = path.join(path.dirname(out), `ai-tiles-${randomUUID()}`);
  const tileFile = (t) => path.join(tmp, `${t}.bin`);
  await fsp.mkdir(tmp, { recursive: true });

  try {
    // 1. Sort the points into tile files (a point near an edge also goes to the neighbour), and the ground surface.
    const ground = new GroundModel(min, max);
    const pending = new Map(); // tile → { buf, used }
    const flush = async (t, p) => {
      if (!p.used) return;
      await fsp.appendFile(tileFile(t), p.buf.subarray(0, p.used));
      p.used = 0;
    };
    let total = 0;
    await forEachNode(dir, meta, async (buf, n) => {
      for (let i = 0; i < n; i++) {
        const o = i * bytesPerPoint;
        const [x, y, z] = xyzAt(buf, o);
        ground.addMin(x, y, z);
        const ix = tileOf(x, 0, nx), iy = tileOf(y, 1, ny);
        const r = rgbAt >= 0 ? buf.readUInt16LE(o + rgbAt) >> rgbShift : 128;
        const g = rgbAt >= 0 ? buf.readUInt16LE(o + rgbAt + 2) >> rgbShift : 128;
        const b = rgbAt >= 0 ? buf.readUInt16LE(o + rgbAt + 4) >> rgbShift : 128;
        for (let ty = Math.max(0, iy - 1); ty <= Math.min(ny - 1, iy + 1); ty++) {
          for (let tx = Math.max(0, ix - 1); tx <= Math.min(nx - 1, ix + 1); tx++) {
            const own = tx === ix && ty === iy;
            const x0 = min[0] + tx * tile, y0 = min[1] + ty * tile;
            if (!own && (x < x0 - margin || x > x0 + tile + margin || y < y0 - margin || y > y0 + tile + margin)) continue;
            const t = ty * nx + tx;
            let p = pending.get(t);
            if (!p) pending.set(t, (p = { buf: Buffer.allocUnsafe(REC * 32768), used: 0 }));
            const d = p.used;
            p.buf.writeFloatLE(x - (x0 + tile / 2), d);
            p.buf.writeFloatLE(y - (y0 + tile / 2), d + 4);
            p.buf.writeFloatLE(z - min[2], d + 8);
            p.buf[d + 12] = r; p.buf[d + 13] = g; p.buf[d + 14] = b;
            p.buf.writeInt32LE(own ? total + i : -1, d + 15);
            p.used += REC;
            if (p.used === p.buf.length) await flush(t, p);
          }
        }
      }
      total += n;
    }, (f) => onProgress(0.25 * f));
    for (const [t, p] of pending) await flush(t, p);
    pending.clear();
    ground.build();

    // 2. Each tile to the service; its own points keep the class they got.
    const labels = new Uint8Array(total);
    const tiles = [...Array(nx * ny).keys()].filter((t) => fs.existsSync(tileFile(t)));
    for (const [k, t] of tiles.entries()) {
      const data = await fsp.readFile(tileFile(t));
      const count = data.length / REC;
      // One point per 5 cm cell (the model's own grid; the service thins to it anyway): far less to send.
      const cellOf = new Int32Array(count), cells = new Map();
      const xyz = new Float32Array(3 * count), rgb = new Uint8Array(3 * count);
      let m = 0;
      for (let i = 0; i < count; i++) {
        const d = i * REC;
        const x = data.readFloatLE(d), y = data.readFloatLE(d + 4), z = data.readFloatLE(d + 8);
        const key = (Math.floor(x / GRID) * 8192 + Math.floor(y / GRID)) * 65536 + Math.min(65535, Math.max(0, Math.floor(z / GRID)));
        let c = cells.get(key);
        if (c === undefined) {
          c = m++;
          cells.set(key, c);
          xyz[3 * c] = x; xyz[3 * c + 1] = y; xyz[3 * c + 2] = z;
          rgb[3 * c] = data[d + 12]; rgb[3 * c + 1] = data[d + 13]; rgb[3 * c + 2] = data[d + 14];
        }
        cellOf[i] = c;
      }
      cells.clear();
      const got = await segmentTile(url, xyz.subarray(0, 3 * m), rgb.subarray(0, 3 * m), fetchImpl);
      for (let i = 0; i < count; i++) {
        const idx = data.readInt32LE(i * REC + 15);
        if (idx >= 0) labels[idx] = got[cellOf[i]];
      }
      await fsp.rm(tileFile(t), { force: true });
      onProgress(0.25 + (0.65 * (k + 1)) / tiles.length);
    }

    // 3. Every point with its LAS class.
    const counts = {};
    const writer = await LasWriter.create(out, meta);
    let base = 0;
    try {
      await forEachNode(dir, meta, async (buf, n) => {
        const cls = new Uint8Array(n);
        for (let i = 0; i < n; i++) {
          const name = names[labels[base + i]] ?? 'ground';
          const [x, y, z] = xyzAt(buf, i * bytesPerPoint);
          let c;
          if (ground.isGround(x, y, z)) c = name === 'road marking' ? CLASS.roadMarking : CLASS.ground;
          else if (name === 'ground' || name === 'road marking') c = CLASS.unassigned;
          else if (name === 'natural') {
            const h = z - ground.heightAt(x, y);
            c = h < 0.5 ? CLASS.lowVegetation : h < 2 ? CLASS.mediumVegetation : CLASS.highVegetation;
          } else c = TO_LAS[name];
          cls[i] = c;
          counts[NAME_OF[c]] = (counts[NAME_OF[c]] ?? 0) + 1;
        }
        await writer.write(buf, n, () => true, (i) => cls[i]);
        base += n;
      }, (f) => onProgress(0.9 + 0.1 * f));
    } finally {
      await writer.close();
    }
    onProgress(1);
    return { kept: writer.count, total, counts, corrupt: 0 };
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
}
