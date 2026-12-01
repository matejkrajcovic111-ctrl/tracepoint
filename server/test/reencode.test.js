// Existing DEFAULT octrees are re-encoded to BROTLI once, in the background: the scan stays viewable, nothing is
// lost, and an old octree goes only after the new one is complete and matches.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { loadConfig } from '../lib/config.js';
import { areaDir, createConverter, scanDir } from '../lib/convert.js';
import { openDb } from '../lib/db.js';
import { writeTinyOctree } from './helpers.js';

const OLD = '2026-01-01T00:00:00Z';
const encodingOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'metadata.json'), 'utf8')).encoding;

describe('re-encoding DEFAULT octrees to BROTLI', () => {
  let home, cfg, db, events, runs;
  /** The fake PotreeConverter writes a BROTLI tiny octree (30 points, or `points` in its metadata). */
  let points, failRun, duringRun;
  const run = async ({ files, out, onLine }) => {
    runs.push(out);
    onLine('converting…');
    if (duringRun) await duringRun();
    if (failRun) throw new Error('PotreeConverter stopped with exit code 1. See the conversion log for details.');
    writeTinyOctree(out, { encoding: 'BROTLI' });
    if (points !== 30) {
      const m = JSON.parse(fs.readFileSync(path.join(out, 'metadata.json'), 'utf8'));
      fs.writeFileSync(path.join(out, 'metadata.json'), JSON.stringify({ ...m, points }));
    }
    assert.ok(files.every((f) => fs.existsSync(f)));
  };
  const converter = (over = {}) => createConverter({ cfg, db, run, onEvent: (e) => events.push(e), ...over });

  const addScan = (name = 'S1', { status = 'ready', octree = 'DEFAULT' } = {}) => {
    const id = Number(db.prepare(`INSERT INTO scans (project_id, name, kind, status, source_files, point_count, converted_at)
      VALUES (1, ?, 'drone', ?, '[]', 30, ?)`).run(name, status, OLD).lastInsertRowid);
    const dir = scanDir(cfg, 1, id);
    fs.mkdirSync(dir, { recursive: true });
    writeTinyOctree(dir, { encoding: octree });
    return { id, dir };
  };
  const scanRow = (id) => db.prepare('SELECT * FROM scans WHERE id = ?').get(id);

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-reenc-'));
    cfg = loadConfig({ TP_HOME: home, TP_WEB_DIR: home, TP_PORT: '3400' });
    for (const d of [cfg.projectsDir, cfg.uploadsDir, cfg.trashDir]) fs.mkdirSync(d, { recursive: true });
    db = openDb(cfg.dbFile);
    db.prepare(`INSERT INTO projects (id, name) VALUES (1, 'P')`).run();
    events = []; runs = []; points = 30; failRun = false; duringRun = null;
  });
  afterEach(() => { db.close(); fs.rmSync(home, { recursive: true, force: true }); });

  it('re-encodes a DEFAULT scan', async () => {
    const s = addScan();
    await converter().enqueueReencode({ kind: 'scan', id: s.id });
    assert.equal(encodingOf(s.dir), 'BROTLI');
    assert.ok(!fs.existsSync(`${s.dir}.new`) && !fs.existsSync(`${s.dir}.old`));
    const row = scanRow(s.id);
    assert.equal(row.status, 'ready');
    assert.equal(row.point_count, 30);
    assert.notEqual(row.converted_at, OLD);
    assert.ok(events.some((e) => e.scanId === s.id && e.type === 'status' && e.status === 'ready'));
    assert.ok(events.some((e) => e.scanId === s.id && e.type === 'log' && /^Re-encoded: /.test(e.line)));
    assert.deepEqual(fs.readdirSync(cfg.uploadsDir), []); // the temporary LAS is gone
    assert.deepEqual(fs.readdirSync(cfg.trashDir), []); // not put in the bin
  });

  it('keeps the old octree when the new one does not match', async () => {
    const s = addScan();
    points = 29;
    await converter().enqueueReencode({ kind: 'scan', id: s.id });
    assert.equal(encodingOf(s.dir), 'DEFAULT');
    assert.ok(!fs.existsSync(`${s.dir}.new`));
    assert.equal(scanRow(s.id).converted_at, OLD);
    assert.ok(events.some((e) => e.type === 'log' && e.line === 'ERROR: The re-encoded cloud does not match; the old one is kept.'));
  });

  it('keeps the old octree when the converter fails', async () => {
    const s = addScan();
    failRun = true;
    await converter().enqueueReencode({ kind: 'scan', id: s.id });
    assert.equal(encodingOf(s.dir), 'DEFAULT');
    assert.equal(scanRow(s.id).status, 'ready');
    assert.ok(!fs.existsSync(`${s.dir}.new`));
    assert.deepEqual(fs.readdirSync(cfg.uploadsDir), []);
  });

  it('already BROTLI: run is not called', async () => {
    const s = addScan('S1', { octree: 'BROTLI' });
    await converter().enqueueReencode({ kind: 'scan', id: s.id });
    assert.deepEqual(runs, []);
  });

  it('not enough disk: skipped with a log line', async () => {
    const s = addScan();
    await converter({ freeBytes: async () => 0 }).enqueueReencode({ kind: 'scan', id: s.id });
    assert.deepEqual(runs, []);
    assert.equal(encodingOf(s.dir), 'DEFAULT');
    assert.ok(events.some((e) => e.type === 'log' && /^Not enough free disk space to re-encode \(need [\d.]+ GB\)\.$/.test(e.line)));
  });

  it('scan deleted meanwhile: nothing swapped', async () => {
    const s = addScan();
    const moved = path.join(cfg.trashDir, 'scan-1');
    duringRun = async () => {
      db.prepare(`UPDATE scans SET deleted_at = '2026-11-27T00:00:00Z' WHERE id = ?`).run(s.id);
      fs.renameSync(s.dir, moved);
    };
    await converter().enqueueReencode({ kind: 'scan', id: s.id });
    assert.ok(!fs.existsSync(s.dir) && !fs.existsSync(`${s.dir}.new`));
    assert.equal(encodingOf(moved), 'DEFAULT');
  });

  it('upload jobs run before re-encodes', async () => {
    const a = addScan('A'), b = addScan('B');
    const up = path.join(cfg.uploadsDir, 'u1');
    fs.mkdirSync(up);
    fs.writeFileSync(path.join(up, 'c.las'), 'LASF');
    const c = Number(db.prepare(`INSERT INTO scans (project_id, name, kind, status, source_files) VALUES (1, 'C', 'drone', 'queued', ?)`)
      .run(JSON.stringify([{ name: 'c.las', bytes: 4, path: path.join(up, 'c.las') }])).lastInsertRowid);
    const conv = converter();
    const done = conv.enqueueReencode({ kind: 'scan', id: a.id });
    conv.enqueueReencode({ kind: 'scan', id: b.id });
    conv.enqueue(c);
    await done;
    assert.deepEqual(runs, [`${a.dir}.new`, scanDir(cfg, 1, c), `${b.dir}.new`]);
  });

  it('resume repairs an interrupted swap and re-encodes what is DEFAULT', async () => {
    const s = addScan();
    fs.renameSync(s.dir, `${s.dir}.old`); // stopped between the two renames
    const t = addScan('T');
    fs.mkdirSync(`${t.dir}.new`); // stopped while converting
    const br = addScan('B', { octree: 'BROTLI' });
    await converter().resume();
    for (const x of [s, t]) {
      assert.equal(encodingOf(x.dir), 'BROTLI');
      assert.ok(!fs.existsSync(`${x.dir}.old`) && !fs.existsSync(`${x.dir}.new`));
    }
    assert.ok(!runs.includes(`${br.dir}.new`));
  });

  it('resume deletes temporary files an interrupted job left in the uploads folder, keeps files a scan still needs', async () => {
    const up = cfg.uploadsDir;
    const left = path.join(up, 'left-by-a-cleaning'); fs.mkdirSync(left, { recursive: true });
    fs.writeFileSync(path.join(left, 'cleaned.las'), 'half');
    const kept = path.join(up, 'still-needed'); fs.mkdirSync(kept, { recursive: true });
    fs.writeFileSync(path.join(kept, 'k.las'), 'x');
    db.prepare(`INSERT INTO scans (project_id, name, kind, status, source_files) VALUES (1, 'K', 'drone', 'failed', ?)`)
      .run(JSON.stringify([{ name: 'k.las', bytes: 1, path: path.join(kept, 'k.las') }]));
    await converter().resume();
    assert.ok(!fs.existsSync(left));
    assert.ok(fs.existsSync(path.join(kept, 'k.las')));
  });

  it('areas are re-encoded too', async () => {
    const id = Number(db.prepare(`INSERT INTO areas (project_id, name, polygon, color, status, point_count, built_at)
      VALUES (1, 'North', '[[0,0],[1,0],[1,1]]', '#3b82f6', 'ready', 30, ?)`).run(OLD).lastInsertRowid);
    const dir = areaDir(cfg, 1, id);
    fs.mkdirSync(dir, { recursive: true });
    writeTinyOctree(dir);
    await converter().resume();
    assert.equal(encodingOf(dir), 'BROTLI');
    const row = db.prepare('SELECT * FROM areas WHERE id = ?').get(id);
    assert.equal(row.status, 'ready');
    assert.notEqual(row.built_at, OLD);
    assert.ok(events.some((e) => e.areaId === id && e.type === 'area-status'));
  });
});
