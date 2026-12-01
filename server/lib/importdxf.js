// Reads drawn objects from the ENTITIES section of an ASCII DXF for import: LINE, POINT, CIRCLE, LWPOLYLINE,
// POLYLINE (2D and 3D, with VERTEX … SEQEND) and ARC. tracepoint has no arcs, so arcs and polyline bulges become
// polyline pieces of at most 5°. Everything else is counted by type in `skipped`. Objects inside block definitions
// are not read. 2D objects drawn upside down (extrusion 0,0,-1, as mirrored drawings have) are turned back.

const STEP = (5 * Math.PI) / 180;

/** Group code / value pairs of the file. */
function pairs(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  for (let i = 0; i + 1 < lines.length; i += 2) out.push([Number(lines[i].trim()), lines[i + 1]]);
  return out;
}

/** Points along an arc around c (2D) from angle a, sweeping `sweep` radians (sign = direction), at height z. */
function arcPoints(cx, cy, r, a, sweep, z) {
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / STEP - 1e-9));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = a + (sweep * i) / n;
    out.push([cx + r * Math.cos(t), cy + r * Math.sin(t), z]);
  }
  return out;
}

/** The arc pieces from p to q for a bulge (tan of a quarter of the included angle; positive = counter-clockwise). */
function bulgePoints(p, q, bulge) {
  const theta = 4 * Math.atan(bulge);
  const dx = q[0] - p[0], dy = q[1] - p[1];
  const chord = Math.hypot(dx, dy);
  if (!chord || Math.abs(theta) < 1e-9) return [p, q];
  const r = chord / (2 * Math.abs(Math.sin(theta / 2)));
  const h = chord / 2 / Math.tan(theta / 2); // from the chord's middle to the centre, along its left normal
  const cx = (p[0] + q[0]) / 2 - (dy / chord) * h;
  const cy = (p[1] + q[1]) / 2 + (dx / chord) * h;
  const pts = arcPoints(cx, cy, r, Math.atan2(p[1] - cy, p[0] - cx), theta, p[2]);
  pts[0] = p; pts[pts.length - 1] = q; // exact ends
  return pts;
}

/** Consecutive repeats removed; null when fewer than 2 places remain. */
function cleanRun(v) {
  const out = [];
  for (const p of v) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]) > 1e-9) out.push(p);
  }
  return out.length >= 2 ? out : null;
}

export function readDxfEntities(text) {
  if (text.startsWith('AutoCAD Binary DXF')) throw new Error('This is a binary DXF. Save it as an ASCII DXF and try again.');
  const all = pairs(text);
  // The ENTITIES section only (block definitions live in BLOCKS).
  let start = -1;
  for (let i = 0; i + 1 < all.length; i++) {
    if (all[i][0] === 0 && all[i][1].trim() === 'SECTION' && all[i + 1][0] === 2 && all[i + 1][1].trim() === 'ENTITIES') { start = i + 2; break; }
  }
  const entities = [];
  const skipped = {};
  const skip = (type) => { skipped[type] = (skipped[type] ?? 0) + 1; };
  if (start < 0) return { entities, skipped };

  // Split into records: [type, groups[]].
  const records = [];
  for (let i = start; i < all.length; i++) {
    const [code, raw] = all[i];
    if (code === 0) {
      const type = raw.trim();
      if (type === 'ENDSEC' || type === 'EOF') break;
      records.push({ type, g: [] });
    } else if (records.length) records[records.length - 1].g.push([code, raw]);
  }

  const val = (g, code, dflt = 0) => { const f = g.find((x) => x[0] === code); return f ? Number(f[1]) : dflt; };
  const str = (g, code) => { const f = g.find((x) => x[0] === code); return f ? f[1].trim() : ''; };
  // Extrusion (0,0,-1): the object's own x and z point the other way.
  const flipped = (g) => val(g, 230, 1) < 0;
  const world = (g, x, y, z) => (flipped(g) ? [-x, y, -z] : [x, y, z]);
  const layerOf = (g) => str(g, 8) || '0';
  const finite = (p) => p.every(Number.isFinite);

  for (let i = 0; i < records.length; i++) {
    const { type, g } = records[i];
    const layer = layerOf(g);
    if (type === 'LINE') {
      const a = [val(g, 10), val(g, 20), val(g, 30)], b = [val(g, 11), val(g, 21), val(g, 31)];
      if (finite(a) && finite(b) && Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) > 1e-9) entities.push({ layer, type: 'line', geometry: { a, b } });
      else skip(type);
    } else if (type === 'POINT') {
      const p = [val(g, 10), val(g, 20), val(g, 30)];
      if (finite(p)) entities.push({ layer, type: 'point', geometry: { p } }); else skip(type);
    } else if (type === 'CIRCLE') {
      const r = val(g, 40);
      const c = world(g, val(g, 10), val(g, 20), val(g, 30));
      if (finite(c) && r > 0) entities.push({ layer, type: 'circle', geometry: { c, r } }); else skip(type);
    } else if (type === 'ARC') {
      const r = val(g, 40);
      let a0 = (val(g, 50) * Math.PI) / 180, a1 = (val(g, 51) * Math.PI) / 180;
      while (a1 <= a0) a1 += 2 * Math.PI;
      const local = arcPoints(val(g, 10), val(g, 20), r, a0, a1 - a0, val(g, 30));
      const v = cleanRun(local.map((p) => world(g, p[0], p[1], p[2])));
      if (r > 0 && v && v.every(finite)) entities.push({ layer, type: 'polyline', geometry: { v, closed: false } }); else skip(type);
    } else if (type === 'LWPOLYLINE') {
      const z = val(g, 38);
      const verts = [];
      for (const [code, raw] of g) {
        if (code === 10) verts.push({ x: Number(raw), y: 0, bulge: 0 });
        else if (code === 20 && verts.length) verts[verts.length - 1].y = Number(raw);
        else if (code === 42 && verts.length) verts[verts.length - 1].bulge = Number(raw);
      }
      const closed = (val(g, 70) & 1) === 1;
      const local = [];
      for (let k = 0; k < verts.length; k++) {
        const p = [verts[k].x, verts[k].y, z];
        const nextK = k + 1 < verts.length ? k + 1 : closed ? 0 : -1;
        if (nextK < 0) { local.push(p); break; }
        const q = [verts[nextK].x, verts[nextK].y, z];
        const piece = verts[k].bulge ? bulgePoints(p, q, verts[k].bulge) : [p, q];
        local.push(...piece.slice(0, -1));
        if (nextK === 0) break; // the closing piece ends where the polyline starts
      }
      const v = cleanRun(local.map((p) => world(g, p[0], p[1], p[2])));
      // A closing piece made of arc points is part of the outline: keep "closed" so it joins back to the start.
      if (v && v.every(finite)) entities.push({ layer, type: 'polyline', geometry: { v, closed: closed && v.length > 2 } }); else skip(type);
    } else if (type === 'POLYLINE') {
      const flags = val(g, 70);
      // Polyface meshes (64) and polygon meshes (16) are surfaces, not lines.
      const verts = [];
      let j = i + 1;
      for (; j < records.length && records[j].type === 'VERTEX'; j++) verts.push(records[j].g);
      if (j < records.length && records[j].type === 'SEQEND') i = j; else i = j - 1;
      if (flags & (16 | 64)) { skip(type); continue; }
      const is3d = (flags & 8) === 8;
      const closed = (flags & 1) === 1;
      const elevation = val(g, 30);
      const local = [];
      for (let k = 0; k < verts.length; k++) {
        const vg = verts[k];
        const p = [val(vg, 10), val(vg, 20), is3d ? val(vg, 30) : elevation];
        const bulge = is3d ? 0 : val(vg, 42);
        const nextK = k + 1 < verts.length ? k + 1 : closed ? 0 : -1;
        if (!bulge || nextK < 0) { local.push(p); continue; }
        const q = [val(verts[nextK], 10), val(verts[nextK], 20), elevation];
        const piece = bulgePoints(p, q, bulge);
        local.push(...piece.slice(0, -1));
      }
      const v = cleanRun(is3d ? local : local.map((p) => world(g, p[0], p[1], p[2])));
      if (v && v.every(finite)) entities.push({ layer, type: 'polyline', geometry: { v, closed: closed && v.length > 2 } }); else skip(type);
    } else if (type === 'VERTEX' || type === 'SEQEND') {
      // Belong to a POLYLINE (read above).
    } else skip(type);
  }
  return { entities, skipped };
}
