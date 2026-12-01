// Layers: the project's default layers (owner_id NULL, masters change them) and personal layers (one person's,
// seen by them and by masters). The layer library (layer_sets) keeps the layer tables of imported DXFs.
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { decodeDxf, readDxfLayers } from '../lib/dxflayers.js';
import { tx } from '../lib/db.js';
import { fail, needMaster, needUser, text, wrap } from '../lib/http.js';

export const LINEWEIGHTS = [-3, 0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];

export const toLayer = (r) => ({
  id: r.id, projectId: r.project_id, ownerId: r.owner_id, ownerName: r.owner_name ?? null, name: r.name,
  color: r.color, trueColor: r.true_color, linetype: r.linetype, lineweight: r.lineweight, description: r.description,
  count: r.count ?? 0,
});
const toSet = (r) => ({ id: r.id, name: r.name, sourceName: r.source_name, layers: JSON.parse(r.layers), createdAt: r.created_at });

/** A worker sees default layers and their own; masters see all. */
export const canSeeLayer = (user, row) => row.owner_id == null || user.role === 'master' || row.owner_id === user.id;

/** Validated layer fields from a request body; `partial` for PATCH. */
function layerFields(b = {}, partial = false) {
  const out = {};
  const has = (k) => b[k] !== undefined;
  if (!partial || has('name')) {
    out.name = text(b.name, { field: 'Layer name', max: 100 });
    if (/[<>/\\":;?*|=`]/.test(out.name)) fail(400, 'A layer name cannot contain < > / \\ " : ; ? * | = `');
  }
  if (has('color')) {
    if (!Number.isInteger(b.color) || b.color < 1 || b.color > 255) fail(400, 'Colour must be an AutoCAD colour number 1–255.');
    out.color = b.color;
  }
  if (has('trueColor')) {
    if (b.trueColor !== null && (!Number.isInteger(b.trueColor) || b.trueColor < 0 || b.trueColor > 0xffffff)) fail(400, 'True colour must be 0xRRGGBB.');
    out.true_color = b.trueColor;
  }
  if (has('linetype')) out.linetype = text(b.linetype, { field: 'Linetype', max: 40 }).toUpperCase();
  if (has('lineweight')) {
    if (!LINEWEIGHTS.includes(b.lineweight)) fail(400, 'Unknown lineweight.');
    out.lineweight = b.lineweight;
  }
  if (has('description')) out.description = text(b.description, { field: 'Description', max: 500, required: false });
  return out;
}

export function layersRouter({ db, live, access }) {
  const r = express.Router();
  const dxfUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 2 ** 20, files: 1 } });

  const layerRow = (id) => db.prepare(`SELECT l.*, u.display_name AS owner_name,
      (SELECT COUNT(*) FROM entities e WHERE e.layer_id = l.id AND e.deleted_at IS NULL) AS count
    FROM layers l LEFT JOIN users u ON u.id = l.owner_id WHERE l.id = ?`).get(id);

  const audience = (row) => (row.owner_id == null
    ? access.projectAudience(row.project_id)
    : (u) => u.role === 'master' || u.id === row.owner_id);
  const announce = (row) => live?.send(audience(row), { type: 'layer', projectId: row.project_id, layer: toLayer(row) });

  /** The layer, if this user may see it (404 otherwise), and may change it (403 otherwise). */
  const editableLayer = (req, id) => {
    const user = needUser(req);
    const row = layerRow(Number(id));
    if (!row || !access.canSeeProject(user, row.project_id) || !canSeeLayer(user, row)) fail(404, 'No such layer.');
    if (user.role !== 'master' && row.owner_id !== user.id) fail(403, 'Only a master can change the project layers.');
    return row;
  };

  // SQLite's NOCASE folds only ASCII; names like "Obrubník" need a proper comparison.
  const nameTaken = (projectId, ownerId, name, exceptId = 0) => db
    .prepare('SELECT id, name FROM layers WHERE project_id = ? AND COALESCE(owner_id, 0) = ? AND id <> ?')
    .all(projectId, ownerId ?? 0, exceptId).some((x) => x.name.toLocaleLowerCase('sk') === name.toLocaleLowerCase('sk'));

  const insertLayer = (projectId, ownerId, f) => {
    if (nameTaken(projectId, ownerId, f.name)) fail(409, `A layer named "${f.name}" already exists.`);
    try {
      const id = db.prepare(`INSERT INTO layers (project_id, owner_id, name, color, true_color, linetype, lineweight, description)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(projectId, ownerId, f.name, f.color ?? 7, f.true_color ?? null,
        f.linetype ?? 'CONTINUOUS', f.lineweight ?? -3, f.description ?? '').lastInsertRowid;
      return layerRow(Number(id));
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) fail(409, `A layer named "${f.name}" already exists.`);
      throw e;
    }
  };

  /** Add the default layers of a library set that the project does not have yet (by name, any case). */
  const addDefaults = (projectId, list) => tx(db, () => {
    const key = (n) => n.toLocaleLowerCase('sk');
    const have = new Set(db.prepare('SELECT name FROM layers WHERE project_id = ? AND owner_id IS NULL').all(projectId).map((x) => key(x.name)));
    const added = [];
    for (const l of list) {
      if (have.has(key(l.name))) continue;
      have.add(key(l.name));
      added.push(insertLayer(projectId, null, {
        name: l.name, color: l.color, true_color: l.trueColor, linetype: (l.linetype || 'CONTINUOUS').toUpperCase(),
        lineweight: LINEWEIGHTS.includes(l.lineweight) ? l.lineweight : -3,
      }));
    }
    return added;
  });

  r.get('/projects/:id/layers', wrap((req, res) => {
    const user = needUser(req);
    const p = access.visibleProject(req, req.params.id);
    const rows = db.prepare(`SELECT l.*, u.display_name AS owner_name,
        (SELECT COUNT(*) FROM entities e WHERE e.layer_id = l.id AND e.deleted_at IS NULL) AS count
      FROM layers l LEFT JOIN users u ON u.id = l.owner_id WHERE l.project_id = ?
      ORDER BY l.owner_id IS NOT NULL, u.display_name, l.id`).all(p.id);
    // In an area, the layers of the objects shown there come too (a master's personal layer, read-only).
    const area = access.areaOf(req, p.id);
    const used = area ? new Set(access.visibleEntities(user, p.id, area).map((e) => e.layer_id)) : null;
    res.json(rows.filter((row) => canSeeLayer(user, row) || used?.has(row.id)).map(toLayer));
  }));

  r.post('/projects/:id/layers', wrap((req, res) => {
    const user = needUser(req);
    const p = access.visibleProject(req, req.params.id);
    const personal = user.role !== 'master' || req.body?.personal === true;
    const row = insertLayer(p.id, personal ? user.id : null, layerFields(req.body));
    announce(row);
    res.status(201).json(toLayer(row));
  }));

  r.patch('/layers/:id', wrap((req, res) => {
    const row = editableLayer(req, req.params.id);
    const f = layerFields(req.body, true);
    if (row.name === '0' && row.owner_id == null && f.name !== undefined && f.name !== '0') fail(409, 'Layer 0 cannot be renamed.');
    if (f.name !== undefined && nameTaken(row.project_id, row.owner_id, f.name, row.id)) fail(409, `A layer named "${f.name}" already exists.`);
    const keys = Object.keys(f);
    if (keys.length) {
      try {
        db.prepare(`UPDATE layers SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => f[k]), row.id);
      } catch (e) {
        if (String(e.message).includes('UNIQUE')) fail(409, `A layer named "${f.name}" already exists.`);
        throw e;
      }
    }
    const updated = layerRow(row.id);
    announce(updated);
    res.json(toLayer(updated));
  }));

  r.delete('/layers/:id', wrap((req, res) => {
    const row = editableLayer(req, req.params.id);
    if (row.name === '0' && row.owner_id == null) fail(409, 'Layer 0 cannot be deleted.');
    // Deleted drawing still points at the layer (undo can bring it back), so only a never-used layer goes.
    const any = db.prepare('SELECT COUNT(*) AS n, SUM(deleted_at IS NULL) AS live FROM entities WHERE layer_id = ?').get(row.id);
    if (any.live > 0) fail(409, 'The layer has drawing on it. Move or delete the drawing first.');
    if (any.n > 0) fail(409, 'The layer was used by drawing that can still be brought back with undo; it cannot be deleted.');
    db.prepare('DELETE FROM layers WHERE id = ?').run(row.id);
    live?.send(audience(row), { type: 'layer-deleted', projectId: row.project_id, layerId: row.id });
    res.json({ ok: true });
  }));

  r.post('/projects/:id/layers/import', (req, res, next) => dxfUpload.single('file')(req, res, (err) => {
    if (err) return next(err.code === 'LIMIT_FILE_SIZE' ? Object.assign(new Error('The DXF is larger than 20 MB.'), { status: 413 }) : err);
    next();
  }), wrap((req, res) => {
    const user = needMaster(req);
    const p = access.visibleProject(req, req.params.id);
    if (!req.file) fail(400, 'Choose a DXF file.');
    const original = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    if (path.extname(original).toLowerCase() !== '.dxf') fail(400, 'Only .dxf files can be imported.');
    let list;
    try { list = readDxfLayers(decodeDxf(req.file.buffer)); } catch (e) { fail(400, e.message); }
    if (!list.length) fail(400, 'The DXF has no layer table.');
    const added = addDefaults(p.id, list);
    const setName = path.basename(original, path.extname(original)).slice(0, 100) || 'DXF';
    const setId = db.prepare('INSERT INTO layer_sets (name, source_name, layers, created_by) VALUES (?, ?, ?, ?)')
      .run(setName, original, JSON.stringify(list), user.id).lastInsertRowid;
    for (const row of added) announce(row);
    res.status(201).json({ added: added.map(toLayer), set: toSet(db.prepare('SELECT * FROM layer_sets WHERE id = ?').get(setId)) });
  }));

  r.get('/layer-sets', wrap((req, res) => {
    needMaster(req);
    res.json(db.prepare('SELECT * FROM layer_sets ORDER BY created_at DESC, id DESC').all().map(toSet));
  }));

  const setRow = (id) => db.prepare('SELECT * FROM layer_sets WHERE id = ?').get(Number(id)) || fail(404, 'No such layer set.');

  r.post('/projects/:id/layers/apply-set', wrap((req, res) => {
    needMaster(req);
    const p = access.visibleProject(req, req.params.id);
    const set = setRow(req.body?.setId);
    const added = addDefaults(p.id, JSON.parse(set.layers));
    for (const row of added) announce(row);
    res.json({ added: added.map(toLayer) });
  }));

  r.patch('/layer-sets/:id', wrap((req, res) => {
    needMaster(req);
    const set = setRow(req.params.id);
    db.prepare('UPDATE layer_sets SET name = ? WHERE id = ?').run(text(req.body?.name, { field: 'Name', max: 100 }), set.id);
    res.json(toSet(setRow(set.id)));
  }));

  r.delete('/layer-sets/:id', wrap((req, res) => {
    needMaster(req);
    const set = setRow(req.params.id);
    db.prepare('DELETE FROM layer_sets WHERE id = ?').run(set.id);
    res.json({ ok: true });
  }));

  return r;
}
