// Positive S-JTSK is turned negative everywhere (shared/jtsk.js): uploads while converting, photo indexes, and
// projects from before (drawing, history, areas, pending deletions, photos, octrees).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { boxContains, polygonsContain } from '../lib/clean.js';
import { loadConfig } from '../lib/config.js';
import { createConverter, scanDir } from '../lib/convert.js';
import { openDb } from '../lib/db.js';
import {
  filesArePositiveJtsk, flipDeletionShape, flipGeometry, flipPhotoIndex, flipPhotoIndexes, flipPositiveProjects, flipQuaternion, isPositiveJtsk,
} from '../lib/flipjtsk.js';
import { filterOctreeParallel } from '../lib/parallel.js';
import { readLas, TINY_META, writeTinyOctree } from './helpers.js';

const POS = [474000, 1180000, 250]; // Púchov, as surveyors write it

/** The tiny octree (30 points, x = 474000 + i, y = 1180010, z = 255) in positive S-JTSK. */
function positiveOctree(dir) {
  fs.mkdirSync(dir, { recursive: true });
  writeTinyOctree(dir, { encoding: 'BROTLI' });
  const position = { ...TINY_META.attributes[0], min: [474000, 1180010, 255], max: [474029, 1180010, 255] };
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({
    ...TINY_META, encoding: 'BROTLI', points: 30, offset: POS, attributes: [position, ...TINY_META.attributes.slice(1)],
  }));
}

/** A LAS header (no points) with this extent. */
function lasHeader(file, min, max) {
  const h = Buffer.alloc(227);
  h.write('LASF', 0, 'ascii');
  for (let k = 0; k < 3; k++) { h.writeDoubleLE(max[k], 179 + 16 * k); h.writeDoubleLE(min[k], 187 + 16 * k); }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, h);
}

// Quaternion [w, x, y, z] → 3x3 rotation, applied to a vector.
function rotate([w, x, y, z], v) {
  const m = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
  return m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
}
const close = (a, b, eps = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) < eps);

describe('positive S-JTSK', () => {
  it('is recognised by its range (Y, X positive in the grid; not negative, not local coordinates)', () => {
    assert.equal(isPositiveJtsk([474042, 1180820, 250], [474323, 1181100, 280]), true);
    assert.equal(isPositiveJtsk([-474323, -1181100, 250], [-474042, -1180820, 280]), false);
    assert.equal(isPositiveJtsk([0, 0, 0], [500, 300, 20]), false);
  });

  it('turns geometry: points, ends, centres, vertices; a radius stays', () => {
    assert.deepEqual(flipGeometry({ p: [1, 2, 3] }), { p: [-1, -2, 3] });
    assert.deepEqual(flipGeometry({ a: [1, 2, 3], b: [4, 5, 6] }), { a: [-1, -2, 3], b: [-4, -5, 6] });
    assert.deepEqual(flipGeometry({ c: [1, 2, 3], r: 4 }), { c: [-1, -2, 3], r: 4 });
    assert.deepEqual(flipGeometry({ v: [[1, 2, 3], [4, 5, 6]], closed: true }), { v: [[-1, -2, 3], [-4, -5, 6]], closed: true });
  });

  it('turns a photo: the camera sees every turned point where it saw the original', () => {
    const n = Math.hypot(0.4, 0.3, -0.5, 0.7);
    const q = [0.4 / n, 0.3 / n, -0.5 / n, 0.7 / n];
    const c = [474100, 1180900, 264];
    const index = { cameras: {}, photos: [{ name: 'a.jpg', cam: 'camera_0', p: c, q }] };
    const t = flipPhotoIndex(index);
    assert.deepEqual(t.photos[0].p, [-474100, -1180900, 264]);
    for (const X of [[474105, 1180903, 265], [474090, 1180950, 250], [474100.5, 1180899, 270]]) {
      const before = rotate(q, X.map((v, i) => v - c[i]));
      const after = rotate(t.photos[0].q, [-X[0], -X[1], X[2]].map((v, i) => v - t.photos[0].p[i]));
      assert.ok(close(before, after), `${before} vs ${after}`);
    }
    assert.equal(flipPhotoIndex({ cameras: {}, photos: [{ name: 'a.jpg', p: [-474100, -1180900, 264], q }] }), null);
    assert.deepEqual(flipQuaternion([1, 0, 0, 0]).map((v) => v + 0), [0, 0, 0, 1]);
  });

  it('turns pending deletions with the origin: the same points stay inside', () => {
    const o = [474090, 1180806, 258], o2 = [-474090, -1180806, 258];
    // A camera looking down at the scan, as the browser stores it (column-major, origin-relative).
    const m = [0.02, 0.003, 0, 0, -0.004, 0.025, 0, 0, 0.001, 0.002, -0.01, -0.0001, -3.1, -2.5, 0.3, 1];
    const shape = { polygons: [{ m, poly: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] }] };
    const box = { box: { center: [474150, 1180950, 262], size: [20, 8, 5], yaw: 0.6 } };
    const before = polygonsContain(shape.polygons, o), after = polygonsContain(flipDeletionShape(shape).polygons, o2);
    const boxBefore = boxContains(box.box), boxAfter = boxContains(flipDeletionShape(box).box);
    let inside = 0;
    for (let i = 0; i < 2000; i++) {
      const p = [474050 + (i * 37) % 300, 1180800 + (i * 53) % 300, 250 + (i % 30)];
      const a = before(...p);
      inside += a ? 1 : 0;
      assert.equal(after(-p[0], -p[1], p[2]), a);
      assert.equal(boxAfter(-p[0], -p[1], p[2]), boxBefore(...p));
    }
    assert.ok(inside > 0 && inside < 2000, 'the test polygon covers some of the points');
  });

  it('LAS export turned: x and y negated losslessly, header extent too', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-flip-'));
    try {
      positiveOctree(dir);
      const r = await filterOctreeParallel({ dir, out: path.join(dir, 'turned.las'), spec: { flipXY: true }, workers: 2 });
      assert.equal(r.kept, 30);
      const pts = r.files.flatMap((f) => readLas(f).pts.map((p) => p.xyz)).sort((a, b) => b[0] - a[0]);
      assert.deepEqual(pts.map((p) => p.map((v) => Math.round(v * 1000) / 1000)), Array.from({ length: 30 }, (_, i) => [-474000 - i, -1180010, 255]));
      const h = readLas(r.files[0]);
      assert.ok(h.max[0] <= -474000 && h.min[1] === -1180010);
      assert.equal(filesArePositiveJtsk(r.files), false);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('turning projects and scans', () => {
  let home, cfg, db, runs;
  /** Fake PotreeConverter: the positive tiny octree for a header-only upload, else an octree with the LAS parts' extent. */
  const run = async ({ files, out, onLine }) => {
    onLine('[ 50%, 1s], [INDEXING: 50%]');
    const las = files.map(readLas);
    runs.push(las);
    if (las.every((l) => l.n === 0)) return positiveOctree(out);
    writeTinyOctree(out, { encoding: 'BROTLI' });
    const min = [0, 1, 2].map((k) => Math.min(...las.map((l) => l.min[k]))), max = [0, 1, 2].map((k) => Math.max(...las.map((l) => l.max[k])));
    const n = las.reduce((s, l) => s + l.n, 0);
    const position = { ...TINY_META.attributes[0], min, max };
    fs.writeFileSync(path.join(out, 'metadata.json'), JSON.stringify({ ...TINY_META, encoding: 'BROTLI', points: n, attributes: [position, ...TINY_META.attributes.slice(1)] }));
  };
  const converter = () => createConverter({ cfg, db, run, normalsAvailable: async () => false });
  const row = (id) => db.prepare('SELECT * FROM scans WHERE id = ?').get(id);

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-flipjtsk-'));
    cfg = loadConfig({ TP_HOME: home, TP_WEB_DIR: home, TP_PORT: '3400' });
    for (const d of [cfg.projectsDir, cfg.uploadsDir, cfg.trashDir]) fs.mkdirSync(d, { recursive: true });
    db = openDb(cfg.dbFile);
    db.prepare(`INSERT INTO users (id, username, display_name, password_hash, role) VALUES (1, 'm', 'M', 'x', 'master')`).run();
    runs = [];
  });
  afterEach(() => { db.close(); fs.rmSync(home, { recursive: true, force: true }); });

  it('an upload in positive S-JTSK is converted negative', async () => {
    db.prepare(`INSERT INTO projects (id, name) VALUES (1, 'P')`).run();
    const f = path.join(cfg.uploadsDir, 'u1', 'scan.las');
    lasHeader(f, [474000, 1180010, 255], [474029, 1180010, 255]);
    const id = Number(db.prepare(`INSERT INTO scans (project_id, name, kind, status, source_files) VALUES (1, 'U', 'drone', 'queued', ?)`)
      .run(JSON.stringify([{ name: 'scan.las', bytes: 227, path: f }])).lastInsertRowid);
    await converter().enqueue(id);
    const s = row(id);
    assert.equal(s.status, 'ready', s.error);
    assert.equal(runs.length, 2, 'converted as it is, then turned');
    assert.ok(runs[1].every((l) => l.pts.every((p) => p.xyz[0] < 0 && p.xyz[1] < 0)), 'the second conversion gets turned points');
    assert.ok(s.min_x <= -474029 + 0.01 && s.max_x >= -474000 - 0.01 && s.min_y < 0);
    const p = db.prepare('SELECT origin_x, origin_y FROM projects WHERE id = 1').get();
    assert.ok(p.origin_x < 0 && p.origin_y < 0);
    assert.deepEqual(fs.readdirSync(cfg.uploadsDir), [], 'no temporary files left');
  });

  it('a negative upload is converted once, as before', async () => {
    db.prepare(`INSERT INTO projects (id, name) VALUES (1, 'P')`).run();
    const f = path.join(cfg.uploadsDir, 'u1', 'scan.las');
    lasHeader(f, [-474029, -1180010, 255], [-474000, -1180010, 255]);
    assert.equal(filesArePositiveJtsk([f]), false);
    const id = Number(db.prepare(`INSERT INTO scans (project_id, name, kind, status, source_files) VALUES (1, 'U', 'drone', 'queued', ?)`)
      .run(JSON.stringify([{ name: 'scan.las', bytes: 227, path: f }])).lastInsertRowid);
    await converter().enqueue(id);
    assert.equal(runs.length, 1);
  });

  it('a project from before is turned once at startup: drawing, history, areas, deletions, photos, octree', async () => {
    db.prepare(`INSERT INTO projects (id, name, origin_x, origin_y, origin_z) VALUES (1, 'Puchov', 474000, 1180010, 255), (2, 'Neg', -487090, -1212685, 250)`).run();
    db.prepare(`INSERT INTO layers (id, project_id, name) VALUES (1, 1, '0'), (2, 2, '0')`).run();
    db.prepare(`INSERT INTO entities (id, project_id, layer_id, author_id, type, geometry, props) VALUES
      (1, 1, 1, 1, 'point', '{"p":[474010,1180020,256]}', '{}'),
      (2, 1, 1, 1, 'polyline', '{"v":[[474001,1180011,255],[474002,1180012,255]],"closed":false}', '{}'),
      (3, 2, 2, 1, 'point', '{"p":[-487000,-1212600,250]}', '{}')`).run();
    db.prepare(`INSERT INTO operations (project_id, user_id, entity_id, kind, before, after, entity_version) VALUES (1, 1, 1, 'create', NULL, ?, 1)`)
      .run(JSON.stringify({ layer_id: 1, geometry: '{"p":[474010,1180020,256]}', props: '{}', deleted: false }));
    db.prepare(`INSERT INTO areas (project_id, name, polygon, color) VALUES (1, 'A', '[[474000,1180000],[474050,1180000],[474050,1180050]]', '#ff0000')`).run();
    db.prepare(`INSERT INTO deletions (project_id, mode, shape) VALUES (1, 'remove', ?)`).run(JSON.stringify({ box: { center: [474005, 1180010, 255], size: [2, 2, 2], yaw: 0 } }));
    const scan = Number(db.prepare(`INSERT INTO scans (project_id, name, kind, status, source_files, point_count, min_x, min_y, min_z, max_x, max_y, max_z, converted_at)
      VALUES (1, 'S', 'drone', 'ready', '[]', 30, 474000, 1180010, 255, 474029, 1180010, 255, '2026-01-01T00:00:00Z')`).run().lastInsertRowid);
    positiveOctree(scanDir(cfg, 1, scan));
    const photos = path.join(cfg.projectsDir, '1', 'photos', String(scan));
    fs.mkdirSync(photos, { recursive: true });
    fs.writeFileSync(path.join(photos, 'index.json'), JSON.stringify({ cameras: {}, photos: [{ name: 'a.jpg', cam: 'camera_0', p: [474010, 1180012, 257], q: [1, 0, 0, 0] }] }));

    await converter().resume();

    const geo = (id) => JSON.parse(db.prepare('SELECT geometry FROM entities WHERE id = ?').get(id).geometry);
    assert.deepEqual(geo(1), { p: [-474010, -1180020, 256] });
    assert.deepEqual(geo(2).v, [[-474001, -1180011, 255], [-474002, -1180012, 255]]);
    assert.deepEqual(geo(3), { p: [-487000, -1212600, 250] }, 'a negative project is left alone');
    const op = JSON.parse(db.prepare('SELECT after FROM operations').get().after);
    assert.deepEqual(JSON.parse(op.geometry), { p: [-474010, -1180020, 256] });
    assert.deepEqual(JSON.parse(db.prepare('SELECT polygon FROM areas').get().polygon)[1], [-474050, -1180000]);
    assert.deepEqual(JSON.parse(db.prepare('SELECT shape FROM deletions').get().shape).box.center, [-474005, -1180010, 255]);
    const p = db.prepare('SELECT origin_x, origin_y, origin_z FROM projects WHERE id = 1').get();
    assert.deepEqual([p.origin_x, p.origin_y, p.origin_z], [-474000, -1180010, 255]);
    const index = JSON.parse(fs.readFileSync(path.join(photos, 'index.json'), 'utf8'));
    assert.deepEqual(index.photos[0].p, [-474010, -1180012, 257]);
    assert.deepEqual(index.photos[0].q.map((v) => v + 0), [0, 0, 0, 1]);
    const s = row(scan);
    assert.equal(s.status, 'ready');
    assert.ok(Math.abs(s.min_x + 474029) < 0.01 && Math.abs(s.max_x + 474000) < 0.01 && Math.abs(s.min_y + 1180010) < 0.01, JSON.stringify(s));
    assert.notEqual(s.converted_at, '2026-01-01T00:00:00Z', 'browsers load the new octree');
    assert.equal(fs.existsSync(`${scanDir(cfg, 1, scan)}.old`), false);

    // Once: a second start changes nothing.
    assert.deepEqual(flipPositiveProjects(db), []);
    assert.equal(await flipPhotoIndexes(cfg.projectsDir), 0);
    runs.length = 0;
    await converter().resume();
    assert.equal(runs.length, 0);
    assert.deepEqual(geo(1), { p: [-474010, -1180020, 256] });
  });
});
