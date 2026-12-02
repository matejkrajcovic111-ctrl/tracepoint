// Putting bin items back: a project, a scan, or the octree a cleaning replaced.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { readOctreeInfo, scanDir } from './convert.js';
import { fail } from './http.js';
import { binLocked, moveToTrashNow, trashRow } from './trash.js';

const projectFolder = (cfg, id) => path.join(cfg.projectsDir, String(id));

async function moveBack(cfg, row, target) {
  if (fs.existsSync(target)) fail(409, 'Something already exists where this item would go back; it cannot be restored.');
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.rename(path.join(cfg.trashDir, row.folder), target);
}

/** Point count and extent of an octree folder into the scan row. */
async function readScanStats(db, scanId, dir) {
  const info = readOctreeInfo(JSON.parse(await fsp.readFile(path.join(dir, 'metadata.json'), 'utf8')));
  // A new conversion time (to the millisecond) gives the octree a new address, so browsers do not show the cached one.
  db.prepare(`UPDATE scans SET point_count = ?, min_x = ?, min_y = ?, min_z = ?, max_x = ?, max_y = ?, max_z = ?,
    converted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(info.points, ...info.min, ...info.max, scanId);
}

async function restoreProject(db, cfg, row) {
  await moveBack(cfg, row, projectFolder(cfg, row.project_id));
  db.prepare('UPDATE projects SET deleted_at = NULL WHERE id = ?').run(row.project_id);
  db.prepare('DELETE FROM trash_items WHERE id = ?').run(row.id);
}

/** Bring the item's project back from the bin first, when it is there (and the caller agreed). */
async function ensureProjectBack(db, cfg, projectId, withProject, restored) {
  const p = db.prepare('SELECT deleted_at FROM projects WHERE id = ?').get(projectId);
  if (!p) fail(404, 'The project of this item no longer exists.');
  if (!p.deleted_at) return;
  const item = db.prepare("SELECT * FROM trash_items WHERE kind = 'project' AND project_id = ? ORDER BY id DESC").get(projectId);
  // No bin record: its folder is gone (deleted for good), so nothing of it can come back.
  if (!item) fail(404, 'The project of this item was deleted for good.');
  if (!withProject) fail(409, 'The project of this scan is in the bin too. Restore the project as well?', 'project-in-bin');
  await restoreProject(db, cfg, item);
  restored.push(item.id);
}

/**
 * Restore one item. Returns the ids of the trash items that went back (a scan may bring its project along).
 * `converter.isQueued(scanId)` keeps a restore away from a scan that is waiting for or in a conversion.
 */
export async function restoreItem(db, cfg, converter, id, opts = {}) {
  const restored = await binLocked(db, () => restoreNow(db, cfg, converter, id, opts));
  // An octree from before positive S-JTSK was turned (flipjtsk.js) is turned now that it is back.
  void converter.flipPositive?.();
  return restored;
}

async function restoreNow(db, cfg, converter, id, { withProject = false }) {
  const row = trashRow(db, id);
  if (!row) fail(404, 'No such item in the bin.');
  const restored = [];
  if (row.kind === 'project') {
    await restoreProject(db, cfg, row);
    restored.push(row.id);
    return restored;
  }
  const scan = db.prepare('SELECT * FROM scans WHERE id = ?').get(row.scan_id);
  if (!scan) fail(404, 'The scan of this item no longer exists.');
  if (row.kind === 'scan') {
    if (!scan.deleted_at) fail(409, 'This scan is not deleted.');
    await ensureProjectBack(db, cfg, scan.project_id, withProject, restored);
    await moveBack(cfg, row, scanDir(cfg, scan.project_id, scan.id));
    db.prepare('UPDATE scans SET deleted_at = NULL WHERE id = ?').run(scan.id);
    db.prepare('DELETE FROM trash_items WHERE id = ?').run(row.id);
    restored.push(row.id);
    return restored;
  }
  // scan-before-clean: swap the current octree with the one in the bin.
  if (scan.deleted_at) fail(409, 'Restore the scan itself first.');
  if (scan.status !== 'ready' || converter.isQueued(scan.id)) fail(409, 'The scan is being converted. Wait until it has finished.');
  await ensureProjectBack(db, cfg, scan.project_id, withProject, restored);
  const dir = scanDir(cfg, scan.project_id, scan.id);
  const afterId = await moveToTrashNow(db, cfg, {
    kind: 'scan-before-clean', projectId: scan.project_id, scanId: scan.id, folder: dir,
    label: `${scan.name} – after cleaning`, userId: row.deleted_by,
  });
  let swapped = false;
  try {
    await moveBack(cfg, row, dir);
    swapped = true;
    await readScanStats(db, scan.id, dir);
  } catch (e) {
    // Undo the half swap: the old octree back into its bin folder, the current one back into the scan.
    if (swapped) await fsp.rename(dir, path.join(cfg.trashDir, row.folder)).catch(() => {});
    const a = trashRow(db, afterId);
    if (a && !fs.existsSync(dir)) {
      await fsp.rename(path.join(cfg.trashDir, a.folder), dir);
      db.prepare('DELETE FROM trash_items WHERE id = ?').run(afterId);
    }
    throw e;
  }
  db.prepare('DELETE FROM trash_items WHERE id = ?').run(row.id);
  restored.push(row.id);
  return restored;
}
