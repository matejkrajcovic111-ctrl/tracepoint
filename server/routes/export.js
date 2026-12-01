// /api/projects/:id/export.txt and export.dxf (the whole drawing), layers.dxf (the layers only, an empty drawing) and POST /api/projects/:id/export (chosen layers or
// objects, DXF 3D or 2D with point labels, TXT with a separator): what the user can see of the drawing, for AutoCAD.
import express from 'express';
import { dxfLayerNames, encodeCp1250, toDxf, toTxt, TXT_SEPARATORS } from '../lib/export.js';
import { fail, needUser, wrap } from '../lib/http.js';
import { canSeeLayer } from './layers.js';

/** attachment; filename="ascii fallback"; filename*=UTF-8''… */
function disposition(name) {
  const ascii = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export function exportRouter({ db, access }) {
  const r = express.Router();

  const load = (req, filter = null) => {
    const user = needUser(req);
    const p = access.visibleProject(req, req.params.id);
    const visible = db.prepare(`SELECT l.*, u.username AS owner_name FROM layers l LEFT JOIN users u ON u.id = l.owner_id
      WHERE l.project_id = ? ORDER BY l.owner_id IS NOT NULL, l.id`).all(p.id).filter((l) => canSeeLayer(user, l));
    const unique = dxfLayerNames(visible.map((l) => ({ name: l.name, owner: l.owner_id != null ? l.owner_name ?? `user${l.owner_id}` : null })));
    const layers = visible.map((l, i) => ({ ...l, name: unique[i] }));
    // What this person sees: the whole project, or the area they work in.
    const rows = access.visibleEntities(user, p.id, access.viewArea(req, p.id));
    const names = new Map(layers.map((l) => [l.id, l.name]));
    const entities = rows.filter((e) => !filter || filter(e)).map((e) => ({
      layer: names.get(e.layer_id) ?? '0', type: e.type, geometry: JSON.parse(e.geometry), props: JSON.parse(e.props),
    }));
    const stamp = new Date().toISOString().slice(0, 10);
    return { p, layers, entities, base: `${p.name}-${stamp}` };
  };
  const pointsOf = (entities) => entities.filter((e) => e.type === 'point')
    .map((e) => ({ number: e.props.number, code: e.props.code ?? '', p: e.geometry.p }));

  r.get('/projects/:id/export.txt', wrap((req, res) => {
    const { entities, base } = load(req);
    res.set('Content-Type', 'text/plain; charset=utf-8');
    res.set('Content-Disposition', disposition(`${base}.txt`));
    res.send(toTxt(pointsOf(entities)));
  }));

  // ?mode=2d: the 2D plan (everything at Z = 0, lines and polylines as LWPOLYLINE); 3D otherwise.
  r.get('/projects/:id/export.dxf', wrap((req, res) => {
    const mode = req.query.mode ?? '3d';
    if (mode !== '2d' && mode !== '3d') fail(400, 'mode must be "2d" or "3d".');
    const { layers, entities, base } = load(req);
    res.set('Content-Type', 'application/dxf');
    res.set('Content-Disposition', disposition(`${base}.dxf`));
    res.send(encodeCp1250(toDxf({ layers, entities, mode })));
  }));

  // An empty drawing with just the layer table this person sees (project layers and their own personal ones; a
  // master gets everyone's): a template to start a drawing in AutoCAD with the project's layers.
  r.get('/projects/:id/layers.dxf', wrap((req, res) => {
    const { p, layers } = load(req);
    const stamp = new Date().toISOString().slice(0, 10);
    res.set('Content-Type', 'application/dxf');
    res.set('Content-Disposition', disposition(`${p.name}-layers-${stamp}.dxf`));
    res.send(encodeCp1250(toDxf({ layers, entities: [] })));
  }));

  // The export dialog: { format: 'dxf'|'txt', layerIds?, ids?, mode?: '3d'|'2d', labels?, textHeight?, separator? }.
  r.post('/projects/:id/export', wrap((req, res) => {
    const b = req.body ?? {};
    if (b.format !== 'dxf' && b.format !== 'txt') fail(400, 'Choose DXF or TXT.');
    const layerIds = Array.isArray(b.layerIds) ? new Set(b.layerIds.map(Number)) : null;
    const ids = Array.isArray(b.ids) ? new Set(b.ids.map(Number)) : null;
    const { layers, entities, base } = load(req, (e) => (!layerIds || layerIds.has(e.layer_id)) && (!ids || ids.has(e.id)));
    if (b.format === 'txt') {
      const separator = Object.hasOwn(TXT_SEPARATORS, b.separator) ? b.separator : 'space';
      res.set('Content-Type', 'text/plain; charset=utf-8');
      res.set('Content-Disposition', disposition(`${base}.txt`));
      return res.send(toTxt(pointsOf(entities), separator));
    }
    const textHeight = Number(b.textHeight);
    const labels = b.labels && typeof b.labels === 'object'
      ? { number: b.labels.number === true, height: b.labels.height === true, code: b.labels.code === true } : null;
    // Only the layers in use go into the table (plus 0), so a part of the drawing does not bring every layer along.
    const used = new Set(entities.map((e) => e.layer));
    res.set('Content-Type', 'application/dxf');
    res.set('Content-Disposition', disposition(`${base}.dxf`));
    res.send(encodeCp1250(toDxf({
      layers: layerIds || ids ? layers.filter((l) => used.has(l.name) || l.name === '0') : layers, entities,
      mode: b.mode === '2d' ? '2d' : '3d', labels, textHeight: textHeight > 0 && textHeight <= 100 ? textHeight : 0.25,
    })));
  }));

  return r;
}
