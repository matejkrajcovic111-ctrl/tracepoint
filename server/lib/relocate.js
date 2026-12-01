// After a data folder (TP_HOME) is moved: scans keep the full path of their uploaded files
// (scans.source_files, used by Retry and the clipping-box cleaning), so those paths follow the folder.
// Everything else in the database is relative to TP_HOME. Server paths are POSIX paths.
import path from 'node:path';

/** Rewrites paths under `oldHome` to the same place under `newHome`. Returns the number of scans changed. */
export function relocateData(db, oldHome, newHome) {
  if (!path.posix.isAbsolute(oldHome) || !path.posix.isAbsolute(newHome)) throw new Error('Both folders must be absolute paths.');
  const from = path.posix.normalize(oldHome).replace(/\/+$/, '');
  const to = path.posix.normalize(newHome).replace(/\/+$/, '');
  const move = (p) => (typeof p === 'string' && (p === from || p.startsWith(from + '/')) ? to + p.slice(from.length) : p);
  const update = db.prepare('UPDATE scans SET source_files = ? WHERE id = ?');
  let changed = 0;
  db.exec('BEGIN');
  try {
    for (const row of db.prepare('SELECT id, source_files FROM scans').all()) {
      const files = JSON.parse(row.source_files);
      const next = files.map((f) => ({ ...f, path: move(f.path) }));
      if (next.some((f, i) => f.path !== files[i].path)) { update.run(JSON.stringify(next), row.id); changed++; }
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return changed;
}
