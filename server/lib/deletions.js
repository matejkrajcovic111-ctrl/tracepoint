// Instant cleaning (masters): Delete with polygons or the clipping box stores a pending deletion; the browser hides
// those points at once (web/src/viewer/deletions.ts, the same rule) and every server reader of scan points skips
// them. Apply (a master's button, or automatically at a time masters set) rebuilds each scan once with all its
// pending deletions. A point of a scan stays iff it is outside every 'remove' shape and inside every 'keep' shape of
// the deletions naming that scan.
import { boxContains, polygonsContain } from './clean.js';

/** At most this many pending deletions per project (the shader's texture; Apply clears them). */
export const MAX_PENDING = 32;

/** keeps(x, y, z) for real coordinates: does the point survive these deletions ({ mode, shape })? */
export function deletionsKeep(rows, origin) {
  const tests = rows.map((d) => {
    const inside = d.shape.box ? boxContains(d.shape.box) : polygonsContain(d.shape.polygons, origin);
    return { inside, keep: d.mode === 'keep' };
  });
  return (x, y, z) => {
    for (const t of tests) if (t.inside(x, y, z) !== t.keep) return false;
    return true;
  };
}

const parse = (r) => ({ id: r.id, projectId: r.project_id, mode: r.mode, shape: JSON.parse(r.shape), userId: r.user_id, createdAt: r.created_at });

/** The pending deletions naming a scan, oldest first. */
export function pendingFor(db, scanId) {
  return db.prepare(`SELECT d.* FROM deletions d JOIN deletion_scans l ON l.deletion_id = d.id
      WHERE l.scan_id = ? ORDER BY d.id`).all(scanId).map(parse);
}

/** The pending deletions of a project, each with the scans it names. */
export function pendingInProject(db, projectId) {
  const links = db.prepare(`SELECT l.deletion_id, l.scan_id FROM deletion_scans l JOIN deletions d ON d.id = l.deletion_id
      WHERE d.project_id = ? ORDER BY l.scan_id`).all(projectId);
  return db.prepare('SELECT * FROM deletions WHERE project_id = ? ORDER BY id').all(projectId)
    .map((r) => ({ ...parse(r), scanIds: links.filter((l) => l.deletion_id === r.id).map((l) => l.scan_id) }));
}

/** Store a pending deletion for these scans; returns it. */
export function addDeletion(db, { projectId, scanIds, mode, shape, userId }) {
  const id = Number(db.prepare('INSERT INTO deletions (project_id, mode, shape, user_id) VALUES (?, ?, ?, ?)')
    .run(projectId, mode, JSON.stringify(shape), userId).lastInsertRowid);
  for (const s of scanIds) db.prepare('INSERT INTO deletion_scans (deletion_id, scan_id) VALUES (?, ?)').run(id, s);
  return pendingInProject(db, projectId).find((d) => d.id === id);
}

/** A scan was rebuilt with these deletions: unlink them from it; a deletion with no scans left is gone. */
export function applyDone(db, scanId, ids) {
  for (const id of ids) db.prepare('DELETE FROM deletion_scans WHERE deletion_id = ? AND scan_id = ?').run(id, scanId);
  db.prepare('DELETE FROM deletions WHERE id NOT IN (SELECT deletion_id FROM deletion_scans)').run();
}

/** A removed scan takes its links along. */
export function forgetScan(db, scanId) {
  db.prepare('DELETE FROM deletion_scans WHERE scan_id = ?').run(scanId);
  db.prepare('DELETE FROM deletions WHERE id NOT IN (SELECT deletion_id FROM deletion_scans)').run();
}

// ---- automatic Apply (masters choose on/off and the time; server local time) --------------------------------
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const validTime = (t) => typeof t === 'string' && TIME.test(t);

export function autoSetting(db) {
  const get = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? null;
  return { on: get('clean_auto') === '1', time: get('clean_auto_time') ?? '02:00', last: get('clean_auto_last') };
}

export function setAutoSetting(db, { on, time }) {
  const set = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
  set('clean_auto', on ? '1' : '0');
  set('clean_auto_time', time);
}

export function markAutoRun(db, now = new Date()) {
  db.prepare("INSERT INTO settings (key, value) VALUES ('clean_auto_last', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(now.toISOString());
}

/**
 * Is the automatic Apply due? On, today's chosen time has passed, and it has not run since that time. A run missed
 * while the server was off or the computer asleep happens as soon as it checks again (the same day).
 */
export function autoApplyDue({ on, time, last }, now = new Date()) {
  if (!on || !validTime(time)) return false;
  const [h, m] = time.split(':').map(Number);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
  if (now < today) return false;
  return !last || new Date(last) < today;
}
