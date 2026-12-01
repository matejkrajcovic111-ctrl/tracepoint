// The bin: deleted projects and scans, and the octrees a cleaning replaced, wait in TP_HOME/trash. Each has a row in
// trash_items so masters can list, restore (lib/restore.js) or purge it. Items older than the retention setting
// (days, default TP_TRASH_DAYS = 7) are removed for good by sweepTrash.
import { photosDir } from './photos.js';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const DAY = 24 * 3600 * 1000;

// Every move in or out of the bin runs one at a time (per database): two restores of one item, an empty-bin during
// a restore, or a sweep beside a delete would otherwise move folders out from under each other.
const locks = new WeakMap();
export function binLocked(db, fn) {
  const next = (locks.get(db) ?? Promise.resolve()).then(() => fn());
  locks.set(db, next.catch(() => {}));
  return next;
}

/** Total size of a folder (or file) in bytes. */
export async function dirSize(p) {
  const st = await fsp.lstat(p).catch(() => null);
  if (!st) return 0;
  if (!st.isDirectory()) return st.size;
  let sum = 0;
  for (const name of await fsp.readdir(p)) sum += await dirSize(path.join(p, name));
  return sum;
}

/** When a folder went into the trash (ms), from the `-<13 digits>` stamp in its name, else its change time. */
export async function trashedAt(dir, name) {
  const m = name.match(/-(\d{13})(?:-|$)/);
  if (m) return Number(m[1]);
  const st = await fsp.lstat(path.join(dir, name));
  return st.ctimeMs;
}

export function getTrashDays(db, cfg) {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'trash_days'").get();
  return row ? Number(row.value) : cfg.trashDays;
}

export function setTrashDays(db, days) {
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new RangeError('Days must be a whole number between 1 and 365.');
  db.prepare("INSERT INTO settings (key, value) VALUES ('trash_days', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
    .run(String(days));
}

/** Move a folder into the trash and record it. Returns the trash item id. */
export const moveToTrash = (db, cfg, item) => binLocked(db, () => moveToTrashNow(db, cfg, item));

/** moveToTrash for code already holding the bin lock. */
export async function moveToTrashNow(db, cfg, { kind, projectId, scanId = null, folder, label, userId = null }) {
  const bytes = await dirSize(folder);
  await fsp.mkdir(cfg.trashDir, { recursive: true });
  const id = Number(db.prepare(`INSERT INTO trash_items (kind, project_id, scan_id, folder, bytes, label, deleted_by, deleted_at)
    VALUES (?, ?, ?, '', ?, ?, ?, ?)`).run(kind, projectId, scanId, bytes, label, userId, new Date().toISOString()).lastInsertRowid);
  const name = `${kind}-${id}-${Date.now()}`;
  try {
    // A project without scans may have no folder yet; keep an empty one so a restore has something to move back.
    if (fs.existsSync(folder)) await fsp.rename(folder, path.join(cfg.trashDir, name));
    else await fsp.mkdir(path.join(cfg.trashDir, name));
  } catch (e) {
    db.prepare('DELETE FROM trash_items WHERE id = ?').run(id);
    throw e;
  }
  db.prepare('UPDATE trash_items SET folder = ? WHERE id = ?').run(name, id);
  return id;
}

export function trashRow(db, id) {
  return db.prepare('SELECT * FROM trash_items WHERE id = ?').get(id);
}

export function listTrash(db, cfg) {
  const days = getTrashDays(db, cfg);
  const rows = db.prepare(`SELECT t.*, p.name AS project_name, u.display_name AS deleted_by_name
    FROM trash_items t LEFT JOIN projects p ON p.id = t.project_id LEFT JOIN users u ON u.id = t.deleted_by
    ORDER BY t.deleted_at DESC, t.id DESC`).all();
  return rows.map((r) => ({
    id: r.id, kind: r.kind, projectId: r.project_id, projectName: r.project_name, scanId: r.scan_id, label: r.label,
    folder: r.folder, bytes: r.bytes, deletedBy: r.deleted_by_name ?? null, deletedAt: r.deleted_at,
    expiresAt: new Date(Date.parse(r.deleted_at) + days * DAY).toISOString(),
  }));
}

async function purgeNow(db, cfg, id) {
  const row = trashRow(db, id);
  if (!row) return false;
  if (row.folder) await fsp.rm(path.join(cfg.trashDir, row.folder), { recursive: true, force: true });
  // A deleted scan's photos stay beside the project's scans until its bin item goes (a restore keeps them).
  if (row.kind === 'scan' && row.scan_id != null) await fsp.rm(photosDir(cfg, row.project_id, row.scan_id), { recursive: true, force: true });
  db.prepare('DELETE FROM trash_items WHERE id = ?').run(id);
  // Without its project folder, the project's scans and older octrees in the bin can never come back: they go too.
  if (row.kind === 'project') {
    for (const o of db.prepare('SELECT id FROM trash_items WHERE project_id = ?').all(row.project_id)) await purgeNow(db, cfg, o.id);
  }
  return true;
}

/** Delete one item for good (its folder and its row; a project takes its other bin items along). */
export const purgeItem = (db, cfg, id) => binLocked(db, () => purgeNow(db, cfg, id));

export const emptyTrash = (db, cfg) => binLocked(db, async () => {
  for (const { id } of db.prepare('SELECT id FROM trash_items').all()) await purgeNow(db, cfg, id);
  // Anything else in the folder (left from before the bin kept records) goes too.
  for (const name of await fsp.readdir(cfg.trashDir).catch(() => [])) {
    await fsp.rm(path.join(cfg.trashDir, name), { recursive: true, force: true });
  }
});

/** Remove expired items, and folders without a record once they are older than the retention. Returns the count. */
export const sweepTrash = (db, cfg, now = Date.now()) => binLocked(db, async () => {
  const limit = getTrashDays(db, cfg) * DAY;
  let removed = 0;
  for (const r of db.prepare('SELECT id, deleted_at FROM trash_items').all()) {
    if (now - Date.parse(r.deleted_at) >= limit && await purgeNow(db, cfg, r.id)) removed++;
  }
  const known = new Set(db.prepare('SELECT folder FROM trash_items').all().map((r) => r.folder));
  for (const name of await fsp.readdir(cfg.trashDir).catch(() => [])) {
    if (known.has(name)) continue;
    try {
      if (now - (await trashedAt(cfg.trashDir, name)) < limit) continue;
      await fsp.rm(path.join(cfg.trashDir, name), { recursive: true, force: true });
      removed++;
    } catch (e) {
      console.error(`trash: could not remove ${name}: ${e.message}`);
    }
  }
  return removed;
});

/** Sweep now and then every 5 minutes; returns a stop function. */
export function startTrashSweeper(db, cfg, log = console.log) {
  const run = () => sweepTrash(db, cfg).then((n) => { if (n) log(`trash: removed ${n} expired item(s)`); }, (e) => log(`trash: ${e.message}`));
  run();
  const timer = setInterval(run, 5 * 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
