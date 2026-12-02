// Positive S-JTSK into the negative form every project uses (shared/jtsk.js): uploaded scans are turned while they
// are converted (convert.js), photo indexes when they come in, and a project from before this (its origin positive)
// once at startup: its drawing, history, areas, pending deletions and photo indexes here, its octrees by the
// converter ('flip' jobs). Turning x and y is a 180° turn about Z, so nothing is mirrored.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { flipXY, isPositiveJtsk } from '../../shared/jtsk.js';

export { flipXY, isPositiveJtsk };

/** An object's geometry turned (points p, a, b, centre c, vertices v; a radius stays). */
export function flipGeometry(g) {
  const out = { ...g };
  for (const k of ['p', 'a', 'b', 'c']) if (Array.isArray(g[k])) out[k] = flipXY(g[k]);
  if (Array.isArray(g.v)) out.v = g.v.map(flipXY);
  return out;
}

/**
 * A COLMAP world → camera rotation [w, x, y, z] for the turned world: R' = R · Rz(180°), as a world point X' = Rz X.
 * q ⊗ (0, 0, 0, 1).
 */
export const flipQuaternion = ([w, x, y, z]) => [-z, y, -x, w];

/** A photo index (photos.js) turned, when its photos are positive S-JTSK; else null. */
export function flipPhotoIndex(index) {
  const ps = index?.photos ?? [];
  if (!ps.length) return null;
  const min = [Infinity, Infinity], max = [-Infinity, -Infinity];
  for (const { p } of ps) for (let k = 0; k < 2; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
  if (!isPositiveJtsk(min, max)) return null;
  return { ...index, photos: ps.map((ph) => ({ ...ph, p: flipXY(ph.p), q: flipQuaternion(ph.q) })) };
}

/**
 * A pending deletion's shape for the turned world, the origin turned with it (o' = (-ox, -oy, oz)), so coordinates
 * relative to the origin turn the same way: a box's centre turns (a box turned 180° is the same box, yaw kept); a
 * polygon's camera matrix m (column-major, applied to origin-relative points) becomes m · diag(-1, -1, 1, 1).
 */
export function flipDeletionShape(shape) {
  if (shape.box) return { ...shape, box: { ...shape.box, center: flipXY(shape.box.center) } };
  if (Array.isArray(shape.polygons)) {
    return { ...shape, polygons: shape.polygons.map((pg) => ({ ...pg, m: pg.m.map((v, i) => (i < 8 ? -v : v)) })) };
  }
  return shape;
}

/** The extent in a LAS or LAZ file's header (the same 227 bytes in both), or null for another file. */
export function lasHeaderExtent(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const h = Buffer.alloc(227);
    if (fs.readSync(fd, h, 0, 227, 0) < 227 || h.toString('ascii', 0, 4) !== 'LASF') return null;
    const d = (o) => h.readDoubleLE(o);
    return { min: [d(187), d(203), d(219)], max: [d(179), d(195), d(211)] };
  } finally { fs.closeSync(fd); }
}

/** Do all these LAS/LAZ files have positive S-JTSK extents? */
export function filesArePositiveJtsk(files) {
  if (!files.length) return false;
  return files.every((f) => { const e = lasHeaderExtent(f); return !!e && isPositiveJtsk(e.min, e.max); });
}

const turnJson = (text, fn) => JSON.stringify(fn(JSON.parse(text)));

/** An operation's before / after (JSON with the geometry as a JSON string) turned. */
function flipOperationState(text) {
  if (text == null) return text;
  const s = JSON.parse(text);
  if (typeof s?.geometry === 'string') s.geometry = turnJson(s.geometry, flipGeometry);
  return JSON.stringify(s);
}

/**
 * Projects whose origin is positive S-JTSK (from a scan uploaded before positive scans were turned): their data in
 * the database is turned, in one transaction with the origin, so it happens once. Returns the project ids.
 */
export function flipPositiveProjects(db) {
  const projects = db.prepare('SELECT id, origin_x, origin_y, origin_z FROM projects WHERE origin_x IS NOT NULL').all()
    .filter((p) => isPositiveJtsk([p.origin_x, p.origin_y], [p.origin_x, p.origin_y]));
  for (const p of projects) {
    db.exec('BEGIN');
    try {
      const geo = db.prepare('UPDATE entities SET geometry = ? WHERE id = ?');
      for (const r of db.prepare('SELECT id, geometry FROM entities WHERE project_id = ?').all(p.id)) geo.run(turnJson(r.geometry, flipGeometry), r.id);
      const op = db.prepare('UPDATE operations SET before = ?, after = ? WHERE id = ?');
      for (const r of db.prepare('SELECT id, before, after FROM operations WHERE project_id = ?').all(p.id)) {
        op.run(flipOperationState(r.before), flipOperationState(r.after), r.id);
      }
      const area = db.prepare('UPDATE areas SET polygon = ? WHERE id = ?');
      for (const r of db.prepare('SELECT id, polygon FROM areas WHERE project_id = ?').all(p.id)) {
        area.run(turnJson(r.polygon, (poly) => poly.map(flipXY)), r.id);
      }
      const del = db.prepare('UPDATE deletions SET shape = ? WHERE id = ?');
      for (const r of db.prepare('SELECT id, shape FROM deletions WHERE project_id = ?').all(p.id)) del.run(turnJson(r.shape, flipDeletionShape), r.id);
      db.prepare('UPDATE projects SET origin_x = ?, origin_y = ? WHERE id = ?').run(-p.origin_x, -p.origin_y, p.id);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  return projects.map((p) => p.id);
}

/** Every photo index (projects/<id>/photos/<scan>/index.json) that is positive S-JTSK, turned. Returns how many. */
export async function flipPhotoIndexes(projectsDir) {
  let n = 0;
  for (const project of await fsp.readdir(projectsDir).catch(() => [])) {
    const photos = path.join(projectsDir, project, 'photos');
    for (const scan of await fsp.readdir(photos).catch(() => [])) {
      const file = path.join(photos, scan, 'index.json');
      let index;
      try { index = JSON.parse(await fsp.readFile(file, 'utf8')); } catch { continue; }
      const turned = flipPhotoIndex(index);
      if (!turned) continue;
      const tmp = `${file}.flip.tmp`;
      await fsp.writeFile(tmp, JSON.stringify(turned));
      await fsp.rename(tmp, file);
      n++;
    }
  }
  return n;
}
