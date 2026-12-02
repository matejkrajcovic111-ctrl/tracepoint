// /api/projects/:id/import/preview and /import: DXF and TXT files into the drawing. The preview says what
// is in the file and where it lies; the import creates everything in one transaction and one undo step, drawn by
// the person importing. DXF layers are kept (an existing layer of the same name, else one made from the file's
// layer table: a project layer by a master, a personal layer by others) or everything goes on one chosen layer.
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { decodeDxf, readDxfLayers } from '../lib/dxflayers.js';
import { createEntityStore, toEntity, validateEntity } from '../lib/entities.js';
import { fail, needUser, wrap } from '../lib/http.js';
import { readDxfEntities } from '../lib/importdxf.js';
import { readTxtPoints } from '../lib/importtxt.js';
import { tx } from '../lib/db.js';
import { BIG } from './entities.js';
import { canSeeLayer, LINEWEIGHTS, toLayer } from './layers.js';

const MAX_OBJECTS = 100_000;
const FAR_M = 5000;
const key = (n) => n.toLocaleLowerCase('sk');

export function importRouter({ db, live, access }) {
  const r = express.Router();
  const store = createEntityStore(db);
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 2 ** 20, files: 1 } });
  const withFile = (req, res, next) => upload.single('file')(req, res, (err) => {
    if (err) return next(err.code === 'LIMIT_FILE_SIZE' ? Object.assign(new Error('The file is larger than 20 MB.'), { status: 413 }) : err);
    next();
  });

  /** The file read into objects: { kind, entities: [{ layer, type, geometry, props?, number? }], … }. */
  const readFile = (req) => {
    if (!req.file) fail(400, 'Choose a DXF or TXT file.');
    const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    const ext = path.extname(name).toLowerCase();
    if (ext === '.dxf') {
      let text, read, table;
      try { text = decodeDxf(req.file.buffer); read = readDxfEntities(text); table = readDxfLayers(text); } catch (e) { fail(400, e.message); }
      return { kind: 'dxf', name, entities: read.entities, skipped: read.skipped, table };
    }
    if (ext === '.txt' || ext === '.csv') {
      const text = new TextDecoder('utf-8').decode(req.file.buffer);
      const order = req.body?.order === 'nxyzc' ? 'nxyzc' : 'nyxzc';
      const read = readTxtPoints(text, { order });
      return {
        kind: 'txt', name, separator: read.separator, header: read.header, errors: read.errors,
        entities: read.points.map((pt) => ({ layer: null, type: 'point', geometry: { p: pt.p }, props: { code: pt.code }, number: pt.number, line: pt.line })),
      };
    }
    fail(400, 'Only .dxf, .txt and .csv files can be imported.');
  };

  const coordsOf = (e) => { const g = e.geometry; return [g.p, g.a, g.b, g.c, ...(g.v ?? [])].filter(Boolean); };
  const isFlat = (e) => coordsOf(e).every((p) => p[2] === 0);
  const lifted = (g, z) => {
    const up = (p) => [p[0], p[1], z];
    const out = { ...g };
    for (const k of ['p', 'a', 'b', 'c']) if (g[k]) out[k] = up(g[k]);
    if (g.v) out.v = g.v.map(up);
    return out;
  };

  /** The extent, and how far (km) its middle is from the project's scans when more than 5 km. */
  const extent = (list, projectId) => {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const e of list) for (const p of coordsOf(e)) for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], p[i]); max[i] = Math.max(max[i], p[i]); }
    if (min[0] === Infinity) return { extent: null, farKm: null };
    const o = db.prepare('SELECT origin_x, origin_y FROM projects WHERE id = ?').get(projectId);
    const d = o?.origin_x == null ? 0 : Math.hypot((min[0] + max[0]) / 2 - o.origin_x, (min[1] + max[1]) / 2 - o.origin_y);
    return { extent: { min, max }, farKm: d > FAR_M ? Math.round(d / 100) / 10 : null };
  };

  /** Layers this user may put objects on, by name (project layers first, then their own personal ones). */
  const layersByName = (user, projectId) => {
    const map = new Map();
    const rows = db.prepare('SELECT * FROM layers WHERE project_id = ? ORDER BY owner_id IS NOT NULL, id').all(projectId);
    for (const l of rows) if ((l.owner_id == null || l.owner_id === user.id) && !map.has(key(l.name))) map.set(key(l.name), l);
    return map;
  };

  r.post('/projects/:id/import/preview', withFile, wrap((req, res) => {
    const user = needUser(req);
    const p = access.visibleProject(req, req.params.id);
    const f = readFile(req);
    const counts = {};
    for (const e of f.entities) counts[e.type] = (counts[e.type] ?? 0) + 1;
    const out = {
      kind: f.kind, name: f.name, count: f.entities.length, counts, flat: f.entities.length > 0 && f.entities.every(isFlat),
      max: MAX_OBJECTS, ...extent(f.entities, p.id),
    };
    if (f.kind === 'dxf') {
      const have = layersByName(user, p.id);
      const per = new Map();
      for (const e of f.entities) per.set(e.layer, (per.get(e.layer) ?? 0) + 1);
      out.skipped = f.skipped;
      out.layers = [...per].sort((a, b) => a[0].localeCompare(b[0], 'sk')).map(([name, count]) => ({ name, count, exists: have.has(key(name)) }));
    } else {
      const used = new Set(db.prepare(`SELECT json_extract(props, '$.number') AS n FROM entities WHERE project_id = ? AND type = 'point'
        AND deleted_at IS NULL`).all(p.id).map((x) => x.n));
      const seen = new Set();
      let duplicates = 0;
      for (const e of f.entities) {
        if (e.number == null) continue;
        if (used.has(e.number) || seen.has(e.number)) duplicates++;
        seen.add(e.number);
      }
      Object.assign(out, {
        separator: f.separator, header: f.header, errors: f.errors.slice(0, 20), errorCount: f.errors.length, duplicates,
        unnumbered: f.entities.filter((e) => e.number == null).length,
        sample: f.entities.slice(0, 5).map((e) => ({ line: e.line, number: e.number, p: e.geometry.p, code: e.props.code })),
      });
    }
    res.json(out);
  }));

  r.post('/projects/:id/import', withFile, wrap((req, res) => {
    const user = needUser(req);
    const p = access.visibleProject(req, req.params.id);
    const f = readFile(req);
    if (!f.entities.length) fail(400, 'There is nothing to import in this file.');
    if (f.entities.length > MAX_OBJECTS) fail(400, `At most ${MAX_OBJECTS} objects can be imported at once.`);
    const b = req.body ?? {};
    const height = b.height === undefined || b.height === '' ? null : Number(String(b.height).replace(',', '.'));
    if (height !== null && !Number.isFinite(height)) fail(400, 'The height must be a number.');
    const oneLayer = b.layerMode === 'one' || f.kind === 'txt';
    const areaId = access.areaOf(req, p.id)?.id ?? null;
    const inside = access.drawCheck(req, p.id); // a worker imports only into their area, entirely inside it
    // Points whose numbers the project has already (or the file repeats) get new numbers when asked.
    let renumbered = 0;
    if (b.renumber === 'yes') {
      const used = new Set(db.prepare(`SELECT json_extract(props, '$.number') AS n FROM entities WHERE project_id = ? AND type = 'point'
        AND deleted_at IS NULL`).all(p.id).map((x) => x.n));
      for (const e of f.entities) {
        if (e.number == null) continue;
        if (used.has(e.number)) { e.number = null; renumbered++; } else used.add(e.number);
      }
    }

    // The chosen layer is checked before anything is written.
    let chosen = null;
    if (oneLayer) {
      chosen = db.prepare('SELECT * FROM layers WHERE id = ? AND project_id = ?').get(Number(b.layerId), p.id);
      if (!chosen) fail(400, 'Choose a layer of this project.');
      if ((chosen.owner_id != null && chosen.owner_id !== user.id) || !canSeeLayer(user, chosen)) fail(403, "This is someone else's personal layer.");
    }

    const made = tx(db, () => {
      const newLayers = [];
      const byName = oneLayer ? null : layersByName(user, p.id);
      const table = new Map((f.table ?? []).map((l) => [key(l.name), l]));
      const layerFor = (name) => {
        if (oneLayer) return chosen.id;
        const k = key(name);
        if (!byName.has(k)) {
          const t = table.get(k) ?? {};
          const lw = LINEWEIGHTS.includes(t.lineweight) ? t.lineweight : -3;
          const owner = user.role === 'master' ? null : user.id;
          const id = Number(db.prepare(`INSERT INTO layers (project_id, owner_id, name, color, true_color, linetype, lineweight, description)
            VALUES (?, ?, ?, ?, ?, ?, ?, '')`).run(p.id, owner, name.slice(0, 255) || '0', t.color ?? 7, t.trueColor ?? null,
            String(t.linetype || 'CONTINUOUS').toUpperCase(), lw).lastInsertRowid);
          const row = db.prepare('SELECT * FROM layers WHERE id = ?').get(id);
          byName.set(k, row);
          newLayers.push(row);
        }
        return byName.get(k).id;
      };
      const items = f.entities.map((e) => {
        const g = height !== null && isFlat(e) ? lifted(e.geometry, height) : e.geometry;
        let checked;
        try { checked = validateEntity(e.type, g, e.props ?? {}); } catch (err) { fail(400, `${e.line ? `Line ${e.line}` : e.type}: ${err.message}`); }
        inside(e.type, checked.geometry);
        return { layerId: layerFor(e.layer ?? '0'), type: e.type, geometry: checked.geometry, props: checked.props, number: e.number ?? null, areaId };
      });
      return { entities: store.createMany(p.id, user.id, items), newLayers };
    });

    for (const row of made.newLayers) {
      const to = row.owner_id == null ? access.projectAudience(p.id) : (u) => u.role === 'master' || u.id === row.owner_id;
      live?.send(to, { type: 'layer', projectId: p.id, layer: toLayer({ ...row, owner_name: row.owner_id ? user.displayName : null }) });
    }
    if (made.entities.length > BIG) live?.send(access.projectAudience(p.id), { type: 'entities-reload', projectId: p.id });
    else for (const e of made.entities) live?.send(access.entityAudience(e), { type: 'entity', projectId: p.id, entity: toEntity(e) });
    res.status(201).json({ created: made.entities.length, layers: made.newLayers.length, renumbered, ...extent(made.entities.map(toEntity), p.id) });
  }));

  return r;
}
