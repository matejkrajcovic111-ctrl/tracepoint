// Cadastre parcels (C-KN) around the clouds: 250 m tiles of the cadastre's WFS, kept in the database, and the
// parcels near a project's scans (extent + 30 m). Corner coordinates are kept exactly as the cadastre sends them.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MARGIN, parcelRange, parcelsNear, parseFeatures, tileBox, tilesFor } from '../lib/parcels.js';

const feature = (ref, label, geometry, point) => ({
  type: 'Feature', id: `CP.${ref}`, geometry,
  properties: { label, nationalCadastralReference: ref, areaValue: { value: 402, '@uom': 'm2' }, referencePoint: { type: 'Point', coordinates: point } },
});
const square = (x, y, s) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]];

describe('parcel tiles', () => {
  it('covers an extent grown by 30 m with 250 m tiles (negative S-JTSK coordinates)', () => {
    // x -577 260 … -577 240 grown to -577 290 … -577 210: tiles -2310 (-577 500 … -577 250) and -2309.
    const keys = tilesFor([{ min: [-577260, -1277490], max: [-577240, -1277480] }]);
    assert.deepEqual(keys.sort(), ['-2309_-5110', '-2309_-5111', '-2310_-5110', '-2310_-5111'].sort());
    assert.deepEqual(tileBox('-2310_-5111'), [-577500, -1277750, -577250, -1277500]);
  });
  it('several extents: each tile once', () => {
    const e = { min: [100, 100], max: [110, 110] };
    assert.deepEqual(tilesFor([e, e]), ['0_0']);
  });
});

describe('parcels from the WFS answer', () => {
  it('keeps every ring of polygons and multipolygons, coordinates untouched', () => {
    const json = {
      type: 'FeatureCollection', features: [
        feature('805211_2402/3.C', '2402/3', { type: 'Polygon', coordinates: [[[-577479.41021492, -1277748.12556863], [-577474.10021506, -1277745.73556782], [-577473.26021496, -1277751.04556844], [-577479.41021492, -1277748.12556863]]] }, [-577475, -1277748]),
        feature('805211_7/1.C', '7/1', { type: 'MultiPolygon', coordinates: [[square(0, 0, 10), square(2, 2, 1)], [square(20, 0, 5)]] }, [5, 5]),
      ],
    };
    const [a, b] = parseFeatures(json);
    assert.deepEqual({ ref: a.ref, label: a.label, area: a.area, point: a.point }, { ref: '805211_2402/3.C', label: '2402/3', area: 402, point: [-577475, -1277748] });
    assert.equal(a.rings[0][0][0], -577479.41021492);
    assert.equal(a.rings[0][0][1], -1277748.12556863);
    assert.deepEqual(a.box, [-577479.41021492, -1277751.04556844, -577473.26021496, -1277745.73556782]);
    assert.equal(b.rings.length, 3, 'outer, hole, second part');
    assert.deepEqual(b.box, [0, 0, 25, 10]);
  });
  it('skips features without geometry or reference', () => {
    assert.deepEqual(parseFeatures({ features: [{ type: 'Feature', geometry: null, properties: {} }] }), []);
  });
});

describe('parcels near the scans', () => {
  const ext = [{ min: [0, 0], max: [100, 100] }];
  const p = (ref, x) => ({ ref, label: ref, area: 1, rings: [square(x, 0, 5)], point: [x + 1, 1], box: [x, 0, x + 5, 5] });
  it(`keeps parcels within ${MARGIN} m of an extent, once each`, () => {
    const near = parcelsNear([p('a', 129), p('b', 131), p('a', 129)], ext);
    assert.deepEqual(near.map((x) => x.ref), ['a']);
  });
  it('no scans: no parcels', () => assert.deepEqual(parcelsNear([p('a', 0)], []), []));
  it('a wider range keeps parcels farther out', () => {
    assert.deepEqual(parcelsNear([p('a', 300), p('b', 360)], ext, 250).map((x) => x.ref), ['a']);
    assert.ok(tilesFor(ext, 500).includes('2_0'), 'the tile 500 m out is fetched');
    assert.ok(!tilesFor(ext).includes('2_0'));
  });
});

describe('parcel range from the request', () => {
  it('30 to 500 m, 100 when missing or not a number', () => {
    assert.equal(parcelRange(undefined), 100);
    assert.equal(parcelRange('abc'), 100);
    assert.equal(parcelRange('250'), 250);
    assert.equal(parcelRange('99999'), 500);
    assert.equal(parcelRange('5'), 30);
  });
});

describe('parcel store (tiles in the database, fetched one at a time)', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { openDb } = await import('../lib/db.js');
  const { createParcelStore } = await import('../lib/parcels.js');
  const WFS = 'http://wfs.test/geoserver/cp/ows';

  function setup(answer, t0 = Date.UTC(2026, 10, 30)) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-parcels-'));
    const db = openDb(path.join(dir, 'p.db'));
    const calls = [];
    let clock = t0;
    const fetchFn = async (url) => {
      calls.push(new URL(url));
      const a = await answer(new URL(url), calls.length);
      if (a instanceof Error) throw a;
      return { ok: true, status: 200, json: async () => a };
    };
    const store = createParcelStore({ db, wfs: WFS, fetchFn, now: () => clock, pageSize: 2 });
    return { db, dir, calls, store, tick: (ms) => { clock += ms; }, done: () => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
  }
  const page = (refs, matched) => ({ type: 'FeatureCollection', numberMatched: matched, features: refs.map((r, i) => feature(r, r, { type: 'Polygon', coordinates: [square(10 + i, 10, 1)] }, [10.5 + i, 10.5])) });

  it('asks the WFS in S-JTSK for the tile, every page, and keeps the parcels', async () => {
    const s = setup((u) => (u.searchParams.get('startIndex') === '0' ? page(['a', 'b'], 3) : page(['c'], 3)));
    try {
      assert.deepEqual(s.store.get(['0_0']), { parcels: [], pending: 1, error: null });
      await s.store.idle();
      const u = s.calls[0];
      assert.equal(u.origin + u.pathname, WFS);
      assert.equal(u.searchParams.get('request'), 'GetFeature');
      assert.equal(u.searchParams.get('srsName'), 'EPSG:5514');
      assert.equal(u.searchParams.get('outputFormat'), 'application/json');
      assert.equal(u.searchParams.get('bbox'), '0,0,250,250,urn:ogc:def:crs:EPSG::5514');
      assert.equal(s.calls.length, 2, 'two pages of 2');
      const r = s.store.get(['0_0']);
      assert.deepEqual([r.pending, r.parcels.map((p) => p.ref)], [0, ['a', 'b', 'c']]);
      assert.equal(s.db.prepare('SELECT COUNT(*) n FROM parcel_tiles').get().n, 1);
    } finally { s.done(); }
  });

  it('a failed tile reports the error and is not asked again within a minute', async () => {
    const s = setup(() => new Error('connect ECONNREFUSED'));
    try {
      s.store.get(['0_0']);
      await s.store.idle();
      const r = s.store.get(['0_0']);
      assert.match(r.error, /ECONNREFUSED/);
      await s.store.idle();
      assert.equal(s.calls.length, 1);
      s.tick(61_000);
      s.store.get(['0_0']);
      await s.store.idle();
      assert.equal(s.calls.length, 2);
    } finally { s.done(); }
  });

  it('serves a tile older than 7 days and fetches it again', async () => {
    let n = 0;
    const s = setup(() => page([`v${++n}`], 1));
    try {
      s.store.get(['0_0']); await s.store.idle();
      s.tick(8 * 86_400_000);
      assert.deepEqual(s.store.get(['0_0']).parcels.map((p) => p.ref), ['v1']);
      await s.store.idle();
      assert.deepEqual(s.store.get(['0_0']).parcels.map((p) => p.ref), ['v2']);
    } finally { s.done(); }
  });

  it('without TP_PARCELS_WFS the store is off and asks nobody', () => {
    const store = createParcelStore({ db: null, wfs: '' });
    assert.deepEqual(store.get(['0_0']), { off: true, parcels: [], pending: 0, error: null });
  });
});

describe('GET /api/projects/:id/parcels', async () => {
  const { client, startInstance, teamProject } = await import('./helpers.js');
  const { createParcelStore } = await import('../lib/parcels.js');
  // The cadastre: parcel "near" next to scan 1, "far" 200 m east of everything, "second" next to scan 2.
  const tile = (key) => {
    const [x0, y0] = tileBox(key);
    return { features: [
      ['near', -487490], ['far', -487200], ['second', -486480],
    ].filter(([, x]) => x >= x0 && x < x0 + 250 && -1212690 >= y0 && -1212690 < y0 + 250)
      .map(([r, x]) => feature(r, r, { type: 'Polygon', coordinates: [square(x, -1212690, 5)] }, [x + 1, -1212689])) };
  };
  let inst, t;
  const fetchFn = async (url) => {
    const b = new URL(url).searchParams.get('bbox').split(',').map(Number);
    return { ok: true, json: async () => tile(`${b[0] / 250}_${b[1] / 250}`) };
  };

  it('answers the parcels near the ready scans to project members only', async () => {
    inst = await startInstance({ parcels: (db) => createParcelStore({ db, wfs: 'http://wfs.test/cp', fetchFn }) });
    try {
      t = await teamProject(inst);
      const scan = (id, x) => inst.db.prepare(`INSERT INTO scans (id, project_id, name, kind, status, source_files, min_x, min_y, min_z, max_x, max_y, max_z)
        VALUES (?, ?, 's', 'other', 'ready', '[]', ?, -1212700, 250, ?, -1212680, 260)`).run(id, t.project.id, x, x + 20);
      scan(1, -487500);
      const url = `/api/projects/${t.project.id}/parcels`;
      const first = await t.jano.get(url);
      assert.equal(first.status, 200);
      assert.equal(first.data.status, 'loading');
      let r;
      for (let i = 0; i < 50 && (r = await t.jano.get(url)).data.status !== 'ready'; i++) await new Promise((ok) => setTimeout(ok, 20));
      assert.deepEqual(r.data.parcels.map((p) => p.ref), ['near']);
      assert.equal(r.data.parcels[0].rings[0][0][0], -487490, 'exact coordinates');
      for (let i = 0; i < 50 && ((r = await t.jano.get(`${url}?range=500`)).data.status !== 'ready'); i++) await new Promise((ok) => setTimeout(ok, 20));
      assert.deepEqual(r.data.parcels.map((p) => p.ref).sort(), ['far', 'near'], 'range=500 reaches the parcel 280 m away');
      scan(2, -486500);
      for (let i = 0; i < 50 && ((r = await t.jano.get(url)).data.status !== 'ready' || r.data.parcels.length < 2); i++) await new Promise((ok) => setTimeout(ok, 20));
      assert.deepEqual(r.data.parcels.map((p) => p.ref).sort(), ['near', 'second']);
      inst.db.prepare("UPDATE scans SET deleted_at = '2026-11-30T00:00:00Z' WHERE id = 1").run();
      assert.deepEqual((await t.jano.get(url)).data.parcels.map((p) => p.ref), ['second'], 'a deleted scan takes its parcels away');
      await t.master.post('/api/users', { username: 'fero', displayName: 'Fero', password: 'worker-pass-1' });
      const fero = client(inst.base);
      await fero.post('/api/login', { username: 'fero', password: 'worker-pass-1' });
      assert.ok([403, 404].includes((await fero.get(url)).status), 'not a member: refused');
    } finally { await inst.close(); }
  });

  it('without TP_PARCELS_WFS: status off', async () => {
    inst = await startInstance();
    try {
      t = await teamProject(inst);
      assert.deepEqual((await t.jano.get(`/api/projects/${t.project.id}/parcels`)).data, { status: 'off', parcels: [], pending: 0, error: null });
    } finally { await inst.close(); }
  });
});
