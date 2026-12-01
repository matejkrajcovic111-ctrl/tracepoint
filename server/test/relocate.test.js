// Moving a data folder: scans keep the full path of their uploaded files, which must follow the folder.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openDb } from '../lib/db.js';
import { relocateData } from '../lib/relocate.js';

function dbWithScans(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-reloc-'));
  const db = openDb(path.join(dir, 'tracepoint.db'));
  db.prepare(`INSERT INTO users (username, display_name, password_hash, role) VALUES ('m', 'M', 'x', 'master')`).run();
  db.prepare(`INSERT INTO projects (name, created_by) VALUES ('P', 1)`).run();
  for (const f of files) {
    db.prepare(`INSERT INTO scans (project_id, name, kind, status, source_files, source_bytes, added_by)
      VALUES (1, 'S', 'slam', 'ready', ?, 1, 1)`).run(JSON.stringify(f));
  }
  return { db, dir };
}
const paths = (db) => db.prepare('SELECT source_files FROM scans ORDER BY id').all().map((r) => JSON.parse(r.source_files).map((f) => f.path));

test('paths inside the old folder move to the new one; others stay', () => {
  const { db, dir } = dbWithScans([
    [{ name: 'a.las', bytes: 1, path: '/home/u/tp-data/uploads/1/a.las' }, { name: 'b.las', bytes: 1, path: '/home/u/tp-data/projects/1/b.las' }],
    [{ name: 'c.las', bytes: 1, path: '/mnt/other/c.las' }],
    [{ name: 'd.las', bytes: 1, path: '/home/u/tp-data-old/d.las' }],
  ]);
  const n = relocateData(db, '/home/u/tp-data/', '/var/lib/tracepoint');
  assert.equal(n, 1);
  assert.deepEqual(paths(db), [
    ['/var/lib/tracepoint/uploads/1/a.las', '/var/lib/tracepoint/projects/1/b.las'],
    ['/mnt/other/c.las'],
    ['/home/u/tp-data-old/d.las'], // a sibling folder whose name only starts the same
  ]);
  assert.equal(relocateData(db, '/home/u/tp-data', '/var/lib/tracepoint'), 0, 'running it again changes nothing');
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('relative folders are refused', () => {
  const { db, dir } = dbWithScans([]);
  assert.throws(() => relocateData(db, 'tp-data', '/var/lib/tracepoint'), /absolute/);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
