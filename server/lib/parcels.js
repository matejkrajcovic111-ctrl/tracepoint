// Cadastre parcels (C-KN) around the clouds, for orientation: the cadastre's WFS (TP_PARCELS_WFS; INSPIRE
// CadastralParcel, asked for in EPSG:5514, the projects' national grid) is read in 250 m tiles, kept in the database
// for every project (public data) and fetched again after 7 days. A project gets the parcels near its scans (each
// scan's extent + the range the viewer chose, 30–500 m, 100 m by default). Corner coordinates stay exactly as the cadastre sends them: only the browser adds a height.

export const TILE = 250;
export const MARGIN = 30;
/** The range a viewer may ask for (Display → Parcels): metres around the scans. */
export const RANGE_MIN = 30, RANGE_MAX = 500, RANGE_DEFAULT = 100;

/** The range from a request's `range`: RANGE_MIN…RANGE_MAX, RANGE_DEFAULT when missing or not a number. */
export function parcelRange(q) {
  const v = Number(q);
  if (q == null || q === '' || !Number.isFinite(v)) return RANGE_DEFAULT;
  return Math.min(RANGE_MAX, Math.max(RANGE_MIN, Math.round(v)));
}

const grow = (e, m) => [e.min[0] - m, e.min[1] - m, e.max[0] + m, e.max[1] + m];

/** Keys ("tx_ty") of the tiles under the extents ({ min: [x, y], max: [x, y] }) grown by `margin`, each once. */
export function tilesFor(extents, margin = MARGIN) {
  const keys = new Set();
  for (const e of extents) {
    const [x0, y0, x1, y1] = grow(e, margin);
    for (let tx = Math.floor(x0 / TILE); tx <= Math.floor(x1 / TILE); tx++) {
      for (let ty = Math.floor(y0 / TILE); ty <= Math.floor(y1 / TILE); ty++) keys.add(`${tx}_${ty}`);
    }
  }
  return [...keys];
}

/** [x0, y0, x1, y1] of a tile. */
export function tileBox(key) {
  const [tx, ty] = key.split('_').map(Number);
  return [tx * TILE, ty * TILE, (tx + 1) * TILE, (ty + 1) * TILE];
}

/**
 * The parcels of a WFS GeoJSON answer: { ref, label, area, rings, point, box }. Every ring of a Polygon or MultiPolygon
 * (holes too); coordinates as received.
 */
export function parseFeatures(json) {
  const out = [];
  for (const f of json?.features ?? []) {
    const g = f?.geometry, pr = f?.properties ?? {};
    const ref = pr.nationalCadastralReference ?? f?.id;
    if (!g || !ref) continue;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    const rings = polys.flat().filter((r) => Array.isArray(r) && r.length >= 2).map((r) => r.map((c) => [c[0], c[1]]));
    if (!rings.length) continue;
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const r of rings) for (const [x, y] of r) {
      if (x < box[0]) box[0] = x; if (y < box[1]) box[1] = y;
      if (x > box[2]) box[2] = x; if (y > box[3]) box[3] = y;
    }
    const rp = pr.referencePoint?.coordinates;
    out.push({
      ref: String(ref), label: String(pr.label ?? ''), area: Number(pr.areaValue?.value ?? pr.areaValue) || null,
      rings, point: Array.isArray(rp) ? [rp[0], rp[1]] : [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], box,
    });
  }
  return out;
}

/** The parcels (each once) whose box touches one of the extents grown by `margin`. */
export function parcelsNear(parcels, extents, margin = MARGIN) {
  const boxes = extents.map((e) => grow(e, margin));
  const seen = new Set(), out = [];
  for (const p of parcels) {
    if (seen.has(p.ref)) continue;
    if (!boxes.some((b) => p.box[0] <= b[2] && p.box[2] >= b[0] && p.box[1] <= b[3] && p.box[3] >= b[1])) continue;
    seen.add(p.ref);
    out.push(p);
  }
  return out;
}

const REFRESH_MS = 7 * 86_400_000;
const RETRY_MS = 60_000;
const LAYER = 'cp:CP.CadastralParcel';

/**
 * The tiles in the database and a queue that fetches missing or old ones, one at a time. get(keys) answers at once
 * with what is there: { parcels, pending (tiles still to come), error (the last failure, if any) }; { off: true }
 * without a WFS address. A failed tile is asked again after a minute at the earliest.
 */
export function createParcelStore({ db, wfs, fetchFn = fetch, now = () => Date.now(), pageSize = 5000, timeoutMs = 90_000 }) {
  const cache = new Map(); // key → { at, parcels }
  const failed = new Map(); // key → { at, error }
  const queue = new Set();
  let running = null;

  function row(key) {
    if (cache.has(key)) return cache.get(key);
    const r = db.prepare('SELECT fetched_at, data FROM parcel_tiles WHERE key = ?').get(key);
    if (!r) return null;
    const v = { at: r.fetched_at, parcels: JSON.parse(r.data) };
    cache.set(key, v);
    return v;
  }

  async function fetchTile(key) {
    const [x0, y0, x1, y1] = tileBox(key);
    const parcels = [];
    for (let start = 0; ; start += pageSize) {
      const u = new URL(wfs);
      const q = {
        service: 'WFS', version: '2.0.0', request: 'GetFeature', typeNames: LAYER, srsName: 'EPSG:5514',
        outputFormat: 'application/json', bbox: `${x0},${y0},${x1},${y1},urn:ogc:def:crs:EPSG::5514`,
        count: String(pageSize), startIndex: String(start),
      };
      for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
      const res = await fetchFn(u.toString(), { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`The cadastre service answered HTTP ${res.status}`);
      const json = await res.json();
      const got = json?.features?.length ?? 0;
      parcels.push(...parseFeatures(json));
      const matched = Number(json?.numberMatched);
      if (got < pageSize || (Number.isFinite(matched) && start + got >= matched)) break;
    }
    const at = now();
    db.prepare('INSERT INTO parcel_tiles (key, fetched_at, data) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET fetched_at = excluded.fetched_at, data = excluded.data')
      .run(key, at, JSON.stringify(parcels));
    cache.set(key, { at, parcels });
  }

  function pump() {
    if (running || !queue.size) return;
    const key = queue.values().next().value;
    running = fetchTile(key)
      .then(() => failed.delete(key))
      .catch((e) => failed.set(key, { at: now(), error: e?.message || String(e) }))
      .finally(() => { queue.delete(key); running = null; pump(); });
  }

  return {
    get(keys) {
      if (!wfs) return { off: true, parcels: [], pending: 0, error: null };
      const parcels = [];
      let pending = 0, error = null;
      for (const key of keys) {
        const r = row(key);
        if (r) parcels.push(...r.parcels);
        const f = failed.get(key);
        if (f) error = f.error;
        const due = !r || now() - r.at > REFRESH_MS;
        if (!due) continue;
        if (!r) pending++;
        if (!f || now() - f.at > RETRY_MS) queue.add(key);
      }
      pump();
      return { parcels, pending, error };
    },
    /** Resolves when the queue is empty (tests). */
    async idle() { while (running) await running; },
  };
}
