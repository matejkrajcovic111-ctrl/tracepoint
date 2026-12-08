// Export for AutoCAD: points as TXT ("number Y X Z code", the Slovak JTSK convention with positive Y = -x and
// X = -y), drawing as an AutoCAD 2000 ASCII DXF with the scans' own (negative) coordinates.

import { HANDLES, TEMPLATE } from './dxf2000-template.js';

const DECIMAL = (v, places) => {
  // Round half up on the decimal value people see, not on the nearest binary double (…5555 → …556).
  const k = 10 ** places;
  const a = Math.abs(v);
  const r = Math.round(Number((a * k).toPrecision(15))) / k;
  return (v < 0 && r !== 0 ? '-' : '') + r.toFixed(places);
};

export const TXT_SEPARATORS = { space: ' ', tab: '\t', comma: ',', semicolon: ';' };

/** One TXT line: number Y X Z code (code left out when empty). */
export function txtLine({ number, code, p }, separator = 'space') {
  const parts = [String(number), DECIMAL(-p[0], 3), DECIMAL(-p[1], 3), DECIMAL(p[2], 3)];
  if (code) parts.push(code);
  return parts.join(TXT_SEPARATORS[separator] ?? ' ');
}

/** All points, sorted by number, Windows line ends. */
export function toTxt(points, separator = 'space') {
  return [...points].sort((a, b) => a.number - b.number).map((p) => `${txtLine(p, separator)}\r\n`).join('');
}

// ---- DXF (AutoCAD 2000, AC1015) ---------------------------------------------------------------
// R12 allows only A–Z 0–9 $ - _ in layer names, so real layer tables ("003_SRAFA STAVBA") failed to load. R2000 takes
// any name AutoCAD itself allows, but needs handles, owners and subclass markers; the fixed part (tables, blocks,
// layouts, dictionaries) comes from dxf2000-template.js, made by tools/make-dxf-template.py.

const LTYPES = [
  { name: 'DASHED', text: '__ __ __ __', pattern: [0.5, -0.25] },
  { name: 'HIDDEN', text: '_ _ _ _ _ _', pattern: [0.25, -0.125] },
  { name: 'CENTER', text: '____ _ ____ _', pattern: [1.25, -0.25, 0.25, -0.25] },
  { name: 'DOT', text: '. . . . . .', pattern: [0, -0.25] },
];
const TEMPLATE_LTYPES = 3; // ByBlock, ByLayer, Continuous

const num = (v) => DECIMAL(v, 4);

/** Everything at Z = 0 (a 2D plan); a point keeps its height for its label. */
function flat(e) {
  const z0 = (p) => [p[0], p[1], 0];
  const q = e.geometry;
  const g = { ...q };
  for (const k of ['p', 'a', 'b', 'c']) if (q[k]) g[k] = z0(q[k]);
  if (q.v) g.v = q.v.map(z0);
  return { ...e, geometry: g, height: q.p?.[2], real: q };
}

/**
 * A 2D plan: lines and open polylines on the same layer that meet end to end (within 1 mm) become one polyline,
 * whatever direction each was drawn in; one that comes back to its start (joined or drawn so) is closed. Only where exactly two ends
 * meet: at a junction of three or more, which pieces belong together is a guess, so they stay apart there. Closed
 * polylines, measurements and contours stay as they are. The joined polyline takes the place of its first piece.
 */
export function joinPieces(entities) {
  const key = (layer, p) => `${layer}\u0000${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)}`;
  const open = (e) => e.type === 'line' || (e.type === 'polyline' && !e.geometry.closed && e.props?.measure !== true && e.props?.contour == null);
  const verts = (e) => (e.type === 'line' ? [e.geometry.a, e.geometry.b] : e.geometry.v);
  const ends = new Map();
  entities.forEach((e, i) => {
    if (!open(e)) return;
    const v = verts(e);
    for (const p of [v[0], v[v.length - 1]]) { const k = key(e.layer, p); if (!ends.has(k)) ends.set(k, []); ends.get(k).push(i); }
  });
  const used = new Set();
  // The other piece ending at p, when exactly two ends meet there and it is not taken yet.
  const partner = (i, layer, p) => {
    const list = ends.get(key(layer, p));
    if (!list || list.length !== 2) return -1;
    const j = list[0] === i ? list[1] : list[0];
    return j === i || used.has(j) ? -1 : j;
  };
  const out = [];
  entities.forEach((e, i) => {
    if (used.has(i)) return;
    if (!open(e)) { out.push(e); return; }
    used.add(i);
    const v = verts(e).slice();
    let tail = i, head = i, pieces = 1;
    for (let j; (j = partner(tail, e.layer, v[v.length - 1])) >= 0; tail = j, pieces++) {
      used.add(j);
      let w = verts(entities[j]);
      if (key(e.layer, w[0]) !== key(e.layer, v[v.length - 1])) w = [...w].reverse();
      v.push(...w.slice(1));
    }
    for (let j; (j = partner(head, e.layer, v[0])) >= 0; head = j, pieces++) {
      used.add(j);
      let w = verts(entities[j]);
      if (key(e.layer, w[w.length - 1]) !== key(e.layer, v[0])) w = [...w].reverse();
      v.unshift(...w.slice(0, -1));
    }
    // Back at its first point (joined, or drawn round without closing): a closed outline.
    const closed = v.length > 3 && key(e.layer, v[0]) === key(e.layer, v[v.length - 1]);
    if (pieces === 1 && !closed) { out.push(e); return; }
    out.push({ ...e, type: 'polyline', geometry: { v: closed ? v.slice(0, -1) : v, closed } });
  });
  return out;
}

/** With an explicit + (no '-0.000': DECIMAL drops the sign of what rounds to zero). */
const signed = (v, places) => { const t = DECIMAL(v, places); return t.startsWith('-') ? t : `+${t}`; };

/**
 * The values written beside a measurement (DI) in the DXF, ASCII only (cp1250 has no Δ or Σ): at the middle of
 * each stretch "d=<2D> s=<3D> dh=<height difference> <slope>%", and from two stretches on "SUM d=… s=…" at the
 * last point. Real heights (also for a 2D export).
 */
export function measureTexts(v) {
  const out = [];
  let D = 0, S = 0;
  for (let i = 1; i < v.length; i++) {
    const a = v[i - 1], b = v[i];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]), dh = b[2] - a[2], s = Math.hypot(d, dh);
    D += d; S += s;
    const slope = d > 1e-9 ? `${signed((dh / d) * 100, 1).replace(/^\+/, '')}%` : '-';
    out.push({ p: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], text: `d=${DECIMAL(d, 3)} s=${DECIMAL(s, 3)} dh=${signed(dh, 3)} ${slope}` });
  }
  if (v.length > 2) out.push({ p: v[v.length - 1], text: `SUM d=${DECIMAL(D, 3)} s=${DECIMAL(S, 3)}` });
  return out;
}

/**
 * The drawing as an AutoCAD 2000 DXF. mode '3d' (default): 3D polylines and real heights; '2d': everything at Z = 0,
 * lines and polylines as LWPOLYLINE. labels: TEXT beside each point (number, height, code) on its layer, textHeight metres.
 */
export function toDxf({ layers, entities: input, mode = '3d', labels = null, textHeight = 0.25 }) {
  const entities = mode === '2d' ? joinPieces(input.map(flat)) : input;
  let next = parseInt(HANDLES.FIRST_FREE, 16);
  const handle = () => (next++).toString(16).toUpperCase();
  const block = () => {
    const out = [];
    const g = (code, value) => { out.push(String(code).padStart(3, ' '), String(value)); };
    const xyz = (p, base = 10) => { g(base, num(p[0])); g(base + 10, num(p[1])); g(base + 20, num(p[2])); };
    return { out, g, xyz, text: () => out.join('\n') };
  };

  // Extent of the drawing, for zoom-extents on opening (a loop: a spread of every coordinate overflows the stack).
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const grow = (p) => { for (let i = 0; i < 3; i++) { if (p[i] < min[i]) min[i] = p[i]; if (p[i] > max[i]) max[i] = p[i]; } };
  for (const e of entities) {
    const q = e.geometry;
    for (const p of [q.p, q.a, q.b, q.c]) if (p) grow(p);
    if (q.v) for (const p of q.v) grow(p);
  }
  if (min[0] === Infinity) { min.fill(0); max.fill(0); }

  const lt = block();
  for (const l of LTYPES) {
    lt.g(0, 'LTYPE'); lt.g(5, handle()); lt.g(330, HANDLES.LTYPE);
    lt.g(100, 'AcDbSymbolTableRecord'); lt.g(100, 'AcDbLinetypeTableRecord');
    lt.g(2, l.name); lt.g(70, 0); lt.g(3, l.text); lt.g(72, 65); lt.g(73, l.pattern.length);
    lt.g(40, num(l.pattern.reduce((sum, x) => sum + Math.abs(x), 0)));
    for (const x of l.pattern) { lt.g(49, num(x)); lt.g(74, 0); }
  }

  const known = new Set(LTYPES.map((l) => l.name));
  // AutoCAD needs layer 0 (first here); Defpoints must be marked not-plotted (group 290 = 0) or the file is refused.
  const zero = layers.find((l) => l.name === '0') ?? { name: '0', color: 7 };
  const tableLayers = [zero, ...layers.filter((l) => l !== zero)];
  const ly = block();
  for (const l of tableLayers) {
    const type = String(l.linetype || '').toUpperCase();
    ly.g(0, 'LAYER'); ly.g(5, handle()); ly.g(330, HANDLES.LAYER);
    ly.g(100, 'AcDbSymbolTableRecord'); ly.g(100, 'AcDbLayerTableRecord');
    ly.g(2, l.name); ly.g(70, 0); ly.g(62, l.color || 7); ly.g(6, known.has(type) ? type : 'Continuous');
    ly.g(290, l.name.toLowerCase() === 'defpoints' ? 0 : 1);
    ly.g(370, Number.isInteger(l.lineweight) ? l.lineweight : -3); ly.g(390, HANDLES.PLOTSTYLE_NORMAL);
  }

  const en = block();
  const head = (type, layer, subclass) => {
    const h = handle();
    en.g(0, type); en.g(5, h); en.g(330, HANDLES.MODEL_SPACE); en.g(100, 'AcDbEntity'); en.g(8, layer); en.g(100, subclass);
    return h;
  };
  const textAt = (layer, p, value) => {
    head('TEXT', layer, 'AcDbText');
    en.xyz(p); en.g(40, num(textHeight)); en.g(1, value); en.g(100, 'AcDbText');
  };
  for (const e of entities) {
    const q = e.geometry;
    // A measurement (DI): its values beside each stretch (2D: at Z 0 like everything else).
    if (e.type === 'polyline' && e.props?.measure === true) {
      for (const m of measureTexts((e.real ?? q).v)) textAt(e.layer, mode === '2d' ? [m.p[0], m.p[1], 0] : m.p, m.text);
    }
    // An index contour (every 5th): its height beside its middle vertex.
    if (e.type === 'polyline' && e.props?.index === true && typeof e.props.contour === 'number') {
      const m = q.v[Math.floor(q.v.length / 2)];
      textAt(e.layer, m, DECIMAL(e.props.contour, 2));
    }
    // 2D: lines too become plain 2D polylines (LWPOLYLINE: x and y only, no Z anywhere).
    const lw = mode === '2d' && (e.type === 'line' || e.type === 'polyline');
    if (lw) {
      const v = e.type === 'line' ? [q.a, q.b] : q.v;
      head('LWPOLYLINE', e.layer, 'AcDbPolyline'); en.g(90, v.length); en.g(70, e.type === 'polyline' && q.closed ? 1 : 0); en.g(43, num(0));
      for (const p of v) { en.g(10, num(p[0])); en.g(20, num(p[1])); }
    } else if (e.type === 'line') {
      head('LINE', e.layer, 'AcDbLine'); en.xyz(q.a); en.xyz(q.b, 11);
    } else if (e.type === 'polyline') {
      const h = head('POLYLINE', e.layer, 'AcDb3dPolyline'); en.g(66, 1); en.xyz([0, 0, 0]); en.g(70, q.closed ? 9 : 8);
      for (const v of q.v) {
        head('VERTEX', e.layer, 'AcDbVertex'); en.g(100, 'AcDb3dPolylineVertex'); en.xyz(v); en.g(70, 32);
      }
      en.g(0, 'SEQEND'); en.g(5, handle()); en.g(330, h); en.g(100, 'AcDbEntity'); en.g(8, e.layer);
    } else if (e.type === 'circle') {
      head('CIRCLE', e.layer, 'AcDbCircle'); en.xyz(q.c); en.g(40, num(q.r));
    } else if (e.type === 'point') {
      head('POINT', e.layer, 'AcDbPoint'); en.xyz(q.p);
      // Labels beside the point, one line each, from the top: number, height, code.
      const z = e.height ?? q.p[2];
      const lines = labels ? [
        labels.number && e.props?.number != null ? String(e.props.number) : null,
        labels.height ? DECIMAL(z, 3) : null,
        labels.code && e.props?.code ? e.props.code : null,
      ].filter((x) => x != null) : [];
      lines.forEach((text, k) => {
        head('TEXT', e.layer, 'AcDbText');
        en.xyz([q.p[0] + textHeight * 0.6, q.p[1] + textHeight * (0.3 - 1.6 * k), q.p[2]]);
        en.g(40, num(textHeight)); en.g(1, text); en.g(100, 'AcDbText');
      });
    }
  }

  const values = {
    EXTMIN_X: num(min[0]), EXTMIN_Y: num(min[1]), EXTMIN_Z: num(min[2]),
    EXTMAX_X: num(max[0]), EXTMAX_Y: num(max[1]), EXTMAX_Z: num(max[2]),
    LTYPE_COUNT: TEMPLATE_LTYPES + LTYPES.length, LTYPES: lt.text(),
    LAYER_COUNT: tableLayers.length, LAYERS: ly.text(), ENTITIES: en.text(),
  };
  values.HANDSEED = next.toString(16).toUpperCase(); // after every handle above was given out
  const text = TEMPLATE.replace(/\{\{(\w+)\}\}\n?/g, (m, k) => {
    const v = String(values[k]);
    return m.endsWith('\n') ? (v ? `${v}\n` : '') : v;
  });
  // Points as a circle with a cross, 0.8 × the label height across (AutoCAD's default is a dot nobody sees).
  const shown = text.replace('$PDMODE\n 70\n0\n', '$PDMODE\n 70\n34\n').replace('$PDSIZE\n 40\n0.0\n', `$PDSIZE\n 40\n${num(textHeight * 0.8)}\n`);
  return shown.replace(/\n/g, '\r\n');
}

// ---- Windows-1250 (what $DWGCODEPAGE ANSI_1250 means) ------------------------------------------
let CP1250 = null;
function cp1250Map() {
  if (CP1250) return CP1250;
  CP1250 = new Map();
  const dec = new TextDecoder('windows-1250');
  for (let b = 0x80; b <= 0xff; b++) {
    const ch = dec.decode(Uint8Array.of(b));
    if (ch !== '�' && !CP1250.has(ch)) CP1250.set(ch, b);
  }
  return CP1250;
}

/** Text → Windows-1250 bytes; characters it cannot hold become '?'. */
export function encodeCp1250(text) {
  const map = cp1250Map();
  const out = [];
  for (const ch of text) {
    const c = ch.codePointAt(0);
    out.push(c < 0x80 ? c : map.get(ch) ?? 0x3f);
  }
  return Buffer.from(out);
}

// Characters AutoCAD does not allow in a layer name.
const NOT_IN_NAME = /[<>/\\":;?*|=`\p{Cc}]/u;

/**
 * DXF layer names for tracepoint layers ({name, owner?}): personal layers are written as "<owner>_<name>" so they
 * stay apart from project layers, characters AutoCAD or Windows-1250 cannot hold become "_", and names are made
 * unique ignoring case (AutoCAD does) by adding _2, _3 …
 */
export function dxfLayerNames(layers) {
  const map = cp1250Map();
  const seen = new Set();
  return layers.map((l) => {
    const raw = l.owner ? `${l.owner}_${l.name}` : l.name;
    let name = [...raw].map((ch) => (NOT_IN_NAME.test(ch) || (ch.codePointAt(0) >= 0x80 && !map.has(ch)) ? '_' : ch)).join('') || '_';
    const base = name;
    for (let i = 2; seen.has(name.toUpperCase()); i++) name = `${base}_${i}`;
    seen.add(name.toUpperCase());
    return name;
  });
}
