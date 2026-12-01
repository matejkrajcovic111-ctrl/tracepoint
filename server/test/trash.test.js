import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../lib/db.js';
import { getTrashDays, moveToTrash, setTrashDays, sweepTrash, trashedAt } from '../lib/trash.js';

const DAY = 24 * 3600 * 1000;

function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-trash-'));
  const cfg = { trashDir: path.join(home, 'trash'), trashDays: 7 };
  fs.mkdirSync(cfg.trashDir);
  const db = openDb(path.join(home, 'tp.db'));
  db.prepare("INSERT INTO users (id, username, display_name, role, password_hash) VALUES (1, 'm', 'M', 'master', 'x')").run();
  db.prepare("INSERT INTO projects (id, name, created_by) VALUES (1, 'P', 1), (2, 'Q', 1)").run();
  const folder = (name) => { const d = path.join(home, name); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'octree.bin'), 'xyz'); return d; };
  return { home, cfg, db, folder, done: () => { db.close(); fs.rmSync(home, { recursive: true, force: true }); } };
}

describe('trash', () => {
  it('reads the time from an entry name', async () => {
    assert.equal(await trashedAt('/nowhere', 'scan-12-1764152000000'), 1764152000000);
    assert.equal(await trashedAt('/nowhere', 'scan-before-clean-5-1764152000000'), 1764152000000);
  });

  it('records a moved folder with its size', async () => {
    const t = setup();
    try {
      const id = await moveToTrash(t.db, t.cfg, { kind: 'project', projectId: 1, folder: t.folder('p1'), label: 'P', userId: 1 });
      const row = t.db.prepare('SELECT * FROM trash_items WHERE id = ?').get(id);
      assert.equal(row.bytes, 3);
      assert.ok(fs.existsSync(path.join(t.cfg.trashDir, row.folder, 'octree.bin')));
      assert.ok(!fs.existsSync(path.join(t.home, 'p1')));
    } finally { t.done(); }
  });

  it('keeps the retention days as a setting, defaulting to the configuration', () => {
    const t = setup();
    try {
      assert.equal(getTrashDays(t.db, t.cfg), 7);
      setTrashDays(t.db, 3);
      assert.equal(getTrashDays(t.db, t.cfg), 3);
      assert.throws(() => setTrashDays(t.db, 0), /1 and 365/);
      assert.throws(() => setTrashDays(t.db, 1.5), /1 and 365/);
    } finally { t.done(); }
  });

  it('removes expired items and stray old folders, keeps younger ones', async () => {
    const t = setup();
    try {
      const oldId = await moveToTrash(t.db, t.cfg, { kind: 'project', projectId: 1, folder: t.folder('a'), label: 'old', userId: 1 });
      const newId = await moveToTrash(t.db, t.cfg, { kind: 'project', projectId: 2, folder: t.folder('b'), label: 'new', userId: 1 });
      const now = Date.now();
      t.db.prepare('UPDATE trash_items SET deleted_at = ? WHERE id = ?').run(new Date(now - 8 * DAY).toISOString(), oldId);
      const oldFolder = t.db.prepare('SELECT folder FROM trash_items WHERE id = ?').get(oldId).folder;
      fs.mkdirSync(path.join(t.cfg.trashDir, `scan-9-${now - 9 * DAY}`)); // left over from before the bin had records
      fs.mkdirSync(path.join(t.cfg.trashDir, `scan-8-${now - DAY}`));
      assert.equal(await sweepTrash(t.db, t.cfg, now), 2);
      assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM trash_items').get().n, 1);
      assert.ok(t.db.prepare('SELECT 1 FROM trash_items WHERE id = ?').get(newId));
      const left = fs.readdirSync(t.cfg.trashDir);
      assert.ok(!left.includes(oldFolder));
      assert.ok(!left.includes(`scan-9-${now - 9 * DAY}`));
      assert.ok(left.includes(`scan-8-${now - DAY}`));
      assert.equal(left.length, 2);
    } finally { t.done(); }
  });
});
