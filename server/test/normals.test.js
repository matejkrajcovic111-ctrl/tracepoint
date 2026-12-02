// Point normals (shading like 3Dsurvey): every conversion adds them before PotreeConverter when it can, and existing
// scans get them once, in the background, without a copy in the bin and only with enough free disk.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { loadConfig } from '../lib/config.js';
import { createConverter, hasNormals, scanDir } from '../lib/convert.js';
import { openDb } from '../lib/db.js';
import { writeTinyOctree } from './helpers.js';

const OLD = '2026-01-01T00:00:00Z';
const NORMALS = ['NormalX', 'NormalY', 'NormalZ'].map((name) => ({ name, type: 'int8', size: 1, numElements: 1, elementSize: 1 }));
const meta = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'metadata.json'), 'utf8'));

describe('point normals', () => {
  let home, cfg, db, runs, normalsCalls, failNormals;
  /** The fake PotreeConverter writes a BROTLI tiny octree, with normals when its inputs came from addNormals. */
  const run = async ({ files, out, onLine }) => {
    runs.push({ files, out });
    onLine('converting…');
    assert.ok(files.every((f) => fs.existsSync(f)), 'its inputs exist');
    writeTinyOctree(out, { encoding: 'BROTLI' });
    if (files.every((f) => f.endsWith('.laz'))) {
      const m = meta(out);
      fs.writeFileSync(path.join(out, 'metadata.json'), JSON.stringify({ ...m, attributes: [...m.attributes, ...NORMALS] }));
    }
  };
  const addNormals = async ({ files, out }) => {
    normalsCalls.push(files);
    if (failNormals) throw new Error('No module named scipy');
    fs.mkdirSync(out, { recursive: true });
    return files.map((f) => { const o = path.join(out, `${path.basename(f, '.las')}.laz`); fs.writeFileSync(o, 'laz'); return o; });
  };
  const filterParts = async ({ out }) => {
    const f = out.replace(/\.las$/, '-1.las');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, 'las');
    return { files: [f], kept: 30, total: 30, corrupt: 0 };
  };
  const converter = (over = {}) => createConverter({ cfg, db, run, addNormals, filterParts, normalsAvailable: async () => true, ...over });

  const addScan = (name = 'S1', { normals = false } = {}) => {
    const id = Number(db.prepare(`INSERT INTO scans (project_id, name, kind, status, source_files, point_count, converted_at)
      VALUES (1, ?, 'drone', 'ready', '[]', 30, ?)`).run(name, OLD).lastInsertRowid);
    const dir = scanDir(cfg, 1, id);
    fs.mkdirSync(dir, { recursive: true });
    writeTinyOctree(dir, { encoding: 'BROTLI' });
    if (normals) fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ ...meta(dir), attributes: [...meta(dir).attributes, ...NORMALS] }));
    return { id, dir };
  };
  const upload = () => {
    const f = path.join(cfg.uploadsDir, 'u1', 'scan.las');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, 'las');
    return Number(db.prepare(`INSERT INTO scans (project_id, name, kind, status, source_files) VALUES (1, 'U', 'drone', 'queued', ?)`)
      .run(JSON.stringify([{ name: 'scan.las', bytes: 3, path: f }])).lastInsertRowid);
  };
  const row = (id) => db.prepare('SELECT * FROM scans WHERE id = ?').get(id);
  const trashCount = () => db.prepare('SELECT COUNT(*) n FROM trash_items').get().n;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-normals-'));
    cfg = loadConfig({ TP_HOME: home, TP_WEB_DIR: home, TP_PORT: '3400' });
    for (const d of [cfg.projectsDir, cfg.uploadsDir, cfg.trashDir]) fs.mkdirSync(d, { recursive: true });
    db = openDb(cfg.dbFile);
    db.prepare(`INSERT INTO projects (id, name) VALUES (1, 'P')`).run();
    runs = []; normalsCalls = []; failNormals = false;
  });
  afterEach(() => { db.close(); fs.rmSync(home, { recursive: true, force: true }); });

  it('hasNormals reads the octree metadata', () => {
    assert.equal(hasNormals({ attributes: [{ name: 'position' }, ...NORMALS] }), true);
    assert.equal(hasNormals({ attributes: [{ name: 'position' }, { name: 'NormalX' }] }), false);
    assert.equal(hasNormals({}), false);
  });

  it('a conversion adds normals before PotreeConverter, and leaves no temporary files', async () => {
    const id = upload();
    await converter().enqueue(id);
    assert.equal(row(id).status, 'ready');
    assert.equal(normalsCalls.length, 1);
    assert.ok(runs[0].files.every((f) => f.endsWith('.laz')), 'converted from the files with normals');
    assert.ok(hasNormals(meta(scanDir(cfg, 1, id))));
    assert.deepEqual(fs.readdirSync(cfg.uploadsDir), [], 'the upload and the normals files are gone');
  });

  it('without normals (scipy missing, too little disk) a conversion still converts the upload as before', async () => {
    failNormals = true;
    const id = upload();
    const conv = converter();
    await conv.enqueue(id);
    assert.equal(row(id).status, 'ready');
    assert.ok(runs[0].files[0].endsWith('scan.las'));
    assert.ok(conv.log(id).some((l) => /without normals/.test(l) && /scipy/.test(l)));
    assert.deepEqual(fs.readdirSync(cfg.uploadsDir), []);
  });

  it('after a restart, ready scans without normals get them in the background: same folder, no bin copy, new version', async () => {
    const a = addScan('A'), b = addScan('B', { normals: true });
    await converter().resume();
    assert.ok(hasNormals(meta(a.dir)));
    assert.notEqual(row(a.id).converted_at, OLD, 'browsers load the new version');
    assert.equal(row(a.id).status, 'ready');
    assert.equal(row(b.id).converted_at, OLD, 'a scan that has normals is left alone');
    assert.equal(normalsCalls.length, 1);
    assert.equal(trashCount(), 0);
    assert.ok(!fs.existsSync(`${a.dir}.new`) && !fs.existsSync(`${a.dir}.old`));
    assert.deepEqual(fs.readdirSync(cfg.uploadsDir), []);
  });

  it('background normals report where they are (export, normals, rebuild; others waiting) and refresh the scan at the end', async () => {
    const a = addScan('A'), b = addScan('B');
    const seen = [], events = [];
    let conv;
    conv = converter({
      onEvent: (e) => events.push(e),
      filterParts: async (o) => { o.onProgress?.(0.5); seen.push(['export', conv.normalsState(a.id), conv.normalsState(b.id)]); return filterParts(o); },
      addNormals: async (o) => { o.onProgress?.(0.4); seen.push(['normals', conv.normalsState(a.id)]); return addNormals(o); },
      run: async (o) => { o.onLine?.('[ 60%, 3s], [INDEXING: 20%, duration: 1s]'); seen.push(['rebuild', conv.normalsState(a.id)]); return run(o); },
    });
    assert.equal(conv.normalsState(a.id), null, 'nothing running yet');
    await conv.resume();
    const first = seen.filter((s) => s[1]?.phase && s[1].phase !== 'waiting');
    assert.deepEqual(first.slice(0, 3).map((s) => s[1]), [
      { phase: 'export', percent: 50 }, { phase: 'normals', percent: 40 }, { phase: 'rebuild', percent: 60 }]);
    assert.deepEqual(seen[0][2], { phase: 'waiting', percent: 0 }, 'the next scan waits its turn');
    assert.equal(conv.normalsState(a.id), null, 'done: no state left');
    for (const id of [a.id, b.id]) assert.ok(events.some((e) => e.scanId === id && e.type === 'status'), `scan ${id} refreshed`);
  });

  it('a background normals run that is skipped (too little disk) still refreshes the scan', async () => {
    const a = addScan('A');
    const events = [];
    await converter({ freeBytes: async () => 1e9, onEvent: (e) => events.push(e) }).resume();
    assert.ok(events.some((e) => e.scanId === a.id && e.type === 'status'));
  });

  it('uploads and cleanings go before the background normals', async () => {
    addScan('A');
    const id = upload();
    const conv = converter();
    db.prepare(`UPDATE scans SET status = 'queued' WHERE id = ?`).run(id);
    await conv.resume();
    assert.ok(runs[0].files[0].includes(`${path.sep}u1${path.sep}`) || normalsCalls[0][0].includes('u1'), 'the upload first');
  });

  it('too little free disk: the scan is left as it is', async () => {
    const a = addScan('A');
    const conv = converter({ freeBytes: async () => 1e9 });
    await conv.resume();
    assert.equal(normalsCalls.length, 0);
    assert.equal(row(a.id).converted_at, OLD);
    assert.ok(!hasNormals(meta(a.dir)));
    assert.ok(conv.log(a.id).some((l) => /free disk/.test(l)));
  });

  it('a failed normals run keeps the old scan', async () => {
    failNormals = true;
    const a = addScan('A');
    await converter().resume();
    assert.equal(row(a.id).converted_at, OLD);
    assert.ok(fs.existsSync(path.join(a.dir, 'octree.bin')));
    assert.ok(!fs.existsSync(`${a.dir}.new`));
    assert.deepEqual(fs.readdirSync(cfg.uploadsDir), []);
  });

  it('TP_NORMALS_BACKFILL=0: existing scans are left alone', async () => {
    const a = addScan('A');
    cfg.normalsBackfill = false;
    await converter().resume();
    assert.equal(normalsCalls.length, 0);
    assert.equal(row(a.id).converted_at, OLD);
  });

  it('without scipy on the server nothing is queued', async () => {
    const a = addScan('A');
    await converter({ normalsAvailable: async () => false }).resume();
    assert.equal(normalsCalls.length, 0);
    assert.equal(row(a.id).converted_at, OLD);
  });
});
