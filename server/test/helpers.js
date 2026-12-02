// Test helpers: an isolated instance (own temp folder, in-memory-like DB file) on a random port.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../app.js';
import { ensureSetupCode } from '../lib/auth.js';
import { loadConfig } from '../lib/config.js';
import { createConverter } from '../lib/convert.js';
import { openDb } from '../lib/db.js';
import { createLiveHub } from '../lib/live.js';
import { createWebServer } from '../lib/webserver.js';
import { encodeBrotliNode } from './brotli-encode.js';

/** A fake PotreeConverter: writes a metadata.json with the given extent. */
export const fakeRun = (meta = {}) => async ({ out, onLine }) => {
  onLine('converting…');
  fs.writeFileSync(path.join(out, 'metadata.json'), JSON.stringify({
    points: 1000,
    boundingBox: { min: [0, 0, 0], max: [100, 100, 100] },
    attributes: [{ name: 'position', min: [-487500.25, -1212650.5, 261.7], max: [-487400, -1212600, 272.4] }],
    ...meta,
  }));
  fs.writeFileSync(path.join(out, 'hierarchy.bin'), Buffer.alloc(22));
  fs.writeFileSync(path.join(out, 'octree.bin'), Buffer.from('0123456789'));
};

export async function startInstance({ run = fakeRun(), parcels = null, tls = null } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-test-'));
  const web = path.join(home, 'web');
  fs.mkdirSync(web);
  fs.writeFileSync(path.join(web, 'index.html'), '<!doctype html><title>app</title>');
  fs.writeFileSync(path.join(web, 'login.html'), '<!doctype html><title>login</title>');
  const cfg = loadConfig({ TP_HOME: home, TP_WEB_DIR: web, TP_PORT: '3400', TP_CLASSIFY_URL: 'http://127.0.0.1:1', // no classification service
    ...(tls ? { TP_TLS_CERT: tls.cert, TP_TLS_KEY: tls.key, TP_TLS_CA: tls.ca } : {}) });
  for (const d of [cfg.projectsDir, cfg.uploadsDir, cfg.trashDir]) fs.mkdirSync(d, { recursive: true });
  const db = openDb(cfg.dbFile);
  ensureSetupCode(db, cfg.setupCodeFile);
  const events = [];
  const converter = createConverter({ cfg, db, run, onEvent: (e) => events.push(e) });
  const live = createLiveHub({ db });
  const { server, web: webServer, scheme, reloadTls } = createWebServer(createApp({ cfg, db, converter, live, ...(parcels ? { parcels: parcels(db) } : {}) }), cfg.tls);
  live.attach(webServer);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `${scheme}://127.0.0.1:${server.address().port}`;
  return {
    cfg, db, converter, events, base, reloadTls,
    async close() {
      live.close();
      await new Promise((r) => server.close(r));
      // Let a conversion or area build still running finish first: it writes to the database (slow CI machines).
      for (let i = 0; i < 300 && converter.busy; i++) await new Promise((r) => setTimeout(r, 50));
      db.close();
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
}

/** A tiny client that keeps its session cookie. */
export function client(base) {
  let cookie = '';
  let area = null; // the work area every request works in (header X-TP-Area), like the browser's
  async function req(method, url, body, { headers = {}, raw = false } = {}) {
    const h = { ...(area != null ? { 'x-tp-area': String(area) } : {}), ...headers };
    if (cookie) h.cookie = cookie;
    if (method !== 'GET') h['x-tp'] = h['x-tp'] ?? '1';
    let payload = body;
    if (body !== undefined && !(body instanceof FormData)) {
      h['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(base + url, { method, headers: h, body: payload, redirect: 'manual' });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
    if (raw) return res;
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  }
  return {
    get: (u, o) => req('GET', u, undefined, o),
    post: (u, b, o) => req('POST', u, b, o),
    patch: (u, b, o) => req('PATCH', u, b, o),
    put: (u, b, o) => req('PUT', u, b, o),
    del: (u, b, o) => req('DELETE', u, b, o),
    get cookie() { return cookie; },
    get area() { return area; },
    set area(id) { area = id; },
  };
}

export function setupCode(inst) {
  return fs.readFileSync(inst.cfg.setupCodeFile, 'utf8').trim();
}

export async function waitFor(fn, ms = 3000) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

export const lasBytes = () => Buffer.concat([Buffer.from('LASF'), Buffer.alloc(400)]);

// A tiny PotreeConverter-2-style octree with S-JTSK-like coordinates: root (2 children), a leaf child,
// and a proxy child whose node lives in a second hierarchy chunk (as in large real scans).
export const TINY_META = {
  version: '2.0', encoding: 'DEFAULT', points: 0,
  scale: [0.001, 0.001, 0.001], offset: [-487500, -1212700, 250],
  hierarchy: { firstChunkSize: 3 * 22, stepSize: 4, depth: 1 },
  attributes: [
    { name: 'position', size: 12, numElements: 3, elementSize: 4, type: 'int32', min: [-487500, -1212690, 255], max: [-487471, -1212690, 255] },
    { name: 'intensity', size: 2, numElements: 1, elementSize: 2, type: 'uint16' },
    { name: 'return number', size: 1, numElements: 1, elementSize: 1, type: 'uint8' },
    { name: 'number of returns', size: 1, numElements: 1, elementSize: 1, type: 'uint8' },
    { name: 'classification', size: 1, numElements: 1, elementSize: 1, type: 'uint8' },
    { name: 'gps-time', size: 8, numElements: 1, elementSize: 8, type: 'double' },
    { name: 'rgb', size: 6, numElements: 3, elementSize: 2, type: 'uint16' },
  ],
};
const BPP = 12 + 2 + 1 + 1 + 1 + 8 + 6;

/** Points on a line x = 0..29 m (real: offset + i), y = 10 m, z = 5 m; intensity i, rgb (i, 2i, 3i). */
export function pointsBuf(from, to) {
  const b = Buffer.alloc((to - from) * BPP);
  for (let i = from; i < to; i++) {
    const o = (i - from) * BPP;
    b.writeInt32LE(i * 1000, o); b.writeInt32LE(10_000, o + 4); b.writeInt32LE(5_000, o + 8);
    b.writeUInt16LE(i, o + 12); b[o + 14] = 1; b[o + 15] = 2; b[o + 16] = 6;
    b.writeDoubleLE(1000 + i, o + 17);
    b.writeUInt16LE(i, o + 25); b.writeUInt16LE(2 * i, o + 27); b.writeUInt16LE(3 * i, o + 29);
  }
  return b;
}

function nodeRec(type, mask, numPoints, offset, size) {
  const b = Buffer.alloc(22);
  b[0] = type; b[1] = mask; b.writeUInt32LE(numPoints, 2);
  b.writeBigInt64LE(BigInt(offset), 6); b.writeBigInt64LE(BigInt(size), 14);
  return b;
}

/** Write the tiny octree (30 points on a line) into dir, as DEFAULT or as BROTLI (compressed nodes). */
export function writeTinyOctree(dir, { encoding = 'DEFAULT' } = {}) {
  const attrs = TINY_META.attributes.map((a) => ({ name: a.name, size: a.size }));
  const node = (from, to) => (encoding === 'BROTLI' ? encodeBrotliNode(pointsBuf(from, to), attrs, to - from) : pointsBuf(from, to));
  const root = node(0, 10), a = node(10, 20), b = node(20, 30);
  fs.writeFileSync(path.join(dir, 'octree.bin'), Buffer.concat([root, a, b]));
  const chunk2 = nodeRec(1, 0, 10, root.length + a.length, b.length);
  const chunk1 = Buffer.concat([
    nodeRec(0, 0b101, 10, 0, root.length),
    nodeRec(1, 0, 10, root.length, a.length),
    nodeRec(2, 0, 0, 3 * 22, chunk2.length), // proxy → chunk 2 right after chunk 1
  ]);
  fs.writeFileSync(path.join(dir, 'hierarchy.bin'), Buffer.concat([chunk1, chunk2]));
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ ...TINY_META, encoding, points: 30 }));
}

/** Minimal LAS 1.2 reader for tests. */
export function readLas(file) {
  const b = fs.readFileSync(file);
  const fmt = b[104], rl = b.readUInt16LE(105), n = b.readUInt32LE(107), start = b.readUInt32LE(96);
  const scale = [0, 1, 2].map((k) => b.readDoubleLE(131 + 8 * k)), offset = [0, 1, 2].map((k) => b.readDoubleLE(155 + 8 * k));
  const pts = [];
  for (let i = 0; i < n; i++) {
    const o = start + i * rl;
    pts.push({
      xyz: [0, 1, 2].map((k) => b.readInt32LE(o + 4 * k) * scale[k] + offset[k]),
      intensity: b.readUInt16LE(o + 12), flags: b[o + 14], cls: b[o + 15],
      gps: b.readDoubleLE(o + 20), rgb: [0, 1, 2].map((k) => b.readUInt16LE(o + 28 + 2 * k)),
    });
  }
  return { fmt, rl, n, min: [b.readDoubleLE(187), b.readDoubleLE(203), b.readDoubleLE(219)], max: [b.readDoubleLE(179), b.readDoubleLE(195), b.readDoubleLE(211)], pts };
}

/** A master, two workers (jano, eva) and one project both workers are members of. */
/** A master, workers Jano and Eva and a project they are members of. With workerAreas, each worker gets a large
 *  work area around the test drawing and works in it, as the browser does (workers draw only inside their area). */
export async function teamProject(inst, name = 'Ulica', { workerAreas = false } = {}) {
  const master = client(inst.base);
  const s = await master.post('/api/setup', { code: setupCode(inst), username: 'matej', displayName: 'Matej', password: 'secret-pass-1' });
  if (s.status !== 201) throw new Error(`setup failed: ${s.status}`);
  const workers = {};
  for (const [u, d] of [['jano', 'Jano'], ['eva', 'Eva']]) {
    await master.post('/api/users', { username: u, displayName: d, password: 'worker-pass-1' });
    workers[u] = client(inst.base);
    await workers[u].post('/api/login', { username: u, password: 'worker-pass-1' });
  }
  const project = (await master.post('/api/projects', { name })).data;
  const users = (await master.get('/api/users')).data;
  await put(inst.base, master, `/api/projects/${project.id}/members`, { userIds: users.filter((x) => x.role === 'worker').map((x) => x.id) });
  if (workerAreas) {
    // Workers draw only inside their area, and these tests (undo, history, groups, import …) have both draw around
    // the same spot. Each gets a 2 km square around it, written straight to the database: the overlap check of the
    // areas API would refuse the second, and overlapping does not matter for what these tests check.
    const [cx, cy] = [-487300, -1212548];
    const square = [[cx - 1000, cy - 1000], [cx + 1000, cy - 1000], [cx + 1000, cy + 1000], [cx - 1000, cy + 1000]];
    for (const u of ['jano', 'eva']) {
      const id = Number(inst.db.prepare(`INSERT INTO areas (project_id, name, polygon, color, worker_id, status) VALUES (?, ?, ?, '#3b82f6', ?, 'ready')`)
        .run(project.id, `Oblasť ${u}`, JSON.stringify(square), users.find((w) => w.username === u).id).lastInsertRowid);
      workers[u].area = id;
    }
  }
  return { master, jano: workers.jano, eva: workers.eva, project, users };
}

/** PUT with the client's cookie (client() has no put). */
export const put = (base, who, url, body) => fetch(base + url, {
  method: 'PUT', headers: { cookie: who.cookie, 'x-tp': '1', 'content-type': 'application/json' }, body: JSON.stringify(body),
});

const INSTALL = path.resolve(import.meta.dirname, '../../install.sh');

/** Runs `script` in bash with install.sh's functions loaded (not its main part); returns stdout. */
export function installSh(script, env = {}) {
  return execFileSync('bash', ['-c', `. "$INSTALL"\n${script}`], {
    env: { ...process.env, TP_SOURCE_ONLY: '1', INSTALL, MSYS_NO_PATHCONV: '1', ...env },
    encoding: 'utf8',
  }).trim();
}
