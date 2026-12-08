import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { readDxfLayers } from '../lib/dxflayers.js';
import { encodeCp1250, joinPieces, toDxf, toTxt, txtLine } from '../lib/export.js';
import { startInstance, teamProject } from './helpers.js';

const P = [-487300.556, -1212548.976, 266.002];

describe('TXT export', () => {
  it('writes number Y X Z code with Y = -x and X = -y, 3 decimals', () => {
    assert.equal(txtLine({ number: 1, code: '618', p: P }), '1 487300.556 1212548.976 266.002 618');
  });

  it('rounds half up in decimal, not by the binary value', () => {
    assert.equal(txtLine({ number: 2, code: '527', p: [-487300.5555, -1212548.9765, 266.0005] }), '2 487300.556 1212548.977 266.001 527');
  });

  it('leaves the code out when there is none', () => {
    assert.equal(txtLine({ number: 3, code: '', p: P }), '3 487300.556 1212548.976 266.002');
  });

  it('sorts by number and ends lines with CRLF', () => {
    const t = toTxt([{ number: 20001, code: '618', p: P }, { number: 10001, code: '527', p: P }]);
    assert.equal(t, '10001 487300.556 1212548.976 266.002 527\r\n20001 487300.556 1212548.976 266.002 618\r\n');
  });
});

describe('DXF export', () => {
  const layers = [
    { name: '0', color: 7, linetype: 'CONTINUOUS' },
    { name: 'obrubník', color: 1, linetype: 'CONTINUOUS' },
    { name: 'okraj cesty', color: 3, linetype: 'DASHED' },
  ];
  const ent = (layer, type, geometry, props = {}) => ({ layer, type, geometry, props });
  const dxf = toDxf({
    layers,
    entities: [
      ent('obrubník', 'line', { a: P, b: [P[0] + 1, P[1], P[2]] }),
      ent('okraj cesty', 'polyline', { v: [P, [P[0] + 1, P[1], P[2]], [P[0] + 1, P[1] + 1, P[2] + 0.5]], closed: false }),
      ent('okraj cesty', 'polyline', { v: [P, [P[0] + 1, P[1], P[2]], [P[0], P[1] + 1, P[2]]], closed: true }),
      ent('0', 'circle', { c: P, r: 2.5 }),
      ent('0', 'point', { p: P }, { number: 10001, code: '618' }),
    ],
  });
  const pairs = dxf.split('\r\n');
  /** Group code / value pairs, and the records (each from a group 0) of one section. */
  const pp = []; for (let i = 0; i + 1 < pairs.length; i += 2) pp.push([pairs[i].trim(), pairs[i + 1]]);
  const section = (name) => {
    const at = pp.findIndex(([c, v], i) => c === '0' && v === 'SECTION' && pp[i + 1][1] === name);
    const end = pp.findIndex(([c, v], i) => i > at && c === '0' && v === 'ENDSEC');
    return pp.slice(at + 2, end);
  };
  const records = (ps) => ps.reduce((out, p) => { if (p[0] === '0') out.push([]); out.at(-1)?.push(p); return out; }, []);
  const ents = section('ENTITIES');
  const groups = (code, value) => ents.filter(([c, v]) => c === String(code) && v === value).length;

  it('is an AutoCAD 2000 DXF in metres for the Central European code page', () => {
    assert.ok(dxf.includes('$ACADVER\r\n  1\r\nAC1015'));
    assert.ok(dxf.includes('$DWGCODEPAGE\r\n  3\r\nANSI_1250'));
    assert.ok(dxf.includes('$INSUNITS\r\n 70\r\n6'));
    assert.ok(dxf.trimEnd().endsWith('EOF'));
    assert.ok(!/\{\{|\}\}/.test(dxf), 'no template marker left');
  });

  it('keeps layer names as they are (spaces too); table counts match their entries', () => {
    const named = toDxf({ layers: [...layers, { name: '003_SRAFA STAVBA', color: 3 }], entities: [] });
    assert.deepEqual(readDxfLayers(named).map((l) => l.name), ['0', 'obrubník', 'okraj cesty', '003_SRAFA STAVBA']);
    assert.equal(readDxfLayers(dxf)[2].linetype, 'DASHED');
    const tables = records(section('TABLES'));
    for (const name of ['LTYPE', 'LAYER']) {
      const head = tables.find((r) => r[0][1] === 'TABLE' && r.some(([c, v]) => c === '2' && v === name));
      const count = Number(head.find(([c]) => c === '70')[1]);
      assert.equal(count, tables.filter((r) => r[0][1] === name).length, name);
    }
    assert.deepEqual(tables.filter((r) => r[0][1] === 'LTYPE').map((r) => r.find(([c]) => c === '2')[1]),
      ['ByBlock', 'ByLayer', 'Continuous', 'DASHED', 'HIDDEN', 'CENTER', 'DOT']);
  });

  it('marks Defpoints as not plotted and every other layer as plotted (AutoCAD rejects a plotted Defpoints)', () => {
    const out = toDxf({ layers: [...layers, { name: 'DEFPOINTS', color: 7 }, { name: 'Defpoints', color: 7 }], entities: [] });
    const p2 = out.split('\r\n'); const all = []; for (let i = 0; i + 1 < p2.length; i += 2) all.push([p2[i].trim(), p2[i + 1]]);
    const recs = all.reduce((o, p) => { if (p[0] === '0') o.push([]); o.at(-1)?.push(p); return o; }, []).filter((r) => r[0][1] === 'LAYER');
    const plot = Object.fromEntries(recs.map((r) => [r.find(([c]) => c === '2')[1], r.find(([c]) => c === '290')?.[1]]));
    assert.equal(plot.DEFPOINTS, '0');
    assert.equal(plot.Defpoints, '0');
    assert.equal(plot['obrubník'], '1');
  });

  it('always has layer 0, first, even when the project has none', () => {
    const out = toDxf({ layers: [{ name: 'obrubník', color: 1 }], entities: [ent('0', 'point', { p: P }, { number: 1 })] });
    assert.deepEqual(readDxfLayers(out).map((l) => l.name), ['0', 'obrubník']);
    const again = toDxf({ layers: [{ name: 'obrubník', color: 1 }, { name: '0', color: 5 }], entities: [] });
    assert.deepEqual(readDxfLayers(again).map((l) => [l.name, l.color]), [['0', 5], ['obrubník', 1]]);
  });

  it('gives every object its own handle below $HANDSEED, owned by model space', () => {
    // ($HANDSEED itself is a group 5 in the header, so handles are taken from the other sections)
    const headerEnd = pp.findIndex(([c, v]) => c === '0' && v === 'ENDSEC');
    const handles = pp.slice(headerEnd).filter(([c]) => c === '5').map(([, v]) => v);
    assert.ok(handles.every((h) => /^[0-9A-F]+$/.test(h)));
    assert.equal(new Set(handles).size, handles.length);
    const seed = parseInt(pp[pp.findIndex(([c, v]) => c === '9' && v === '$HANDSEED') + 1][1], 16);
    assert.ok(handles.every((h) => parseInt(h, 16) < seed));
    const model = records(section('BLOCKS')).find((r) => r.some(([c, v]) => c === '2' && v === '*Model_Space'));
    const ms = model.find(([c]) => c === '330')[1];
    const recs = records(ents);
    for (const r of recs) if (r[0][1] !== 'SEQEND') assert.equal(r.find(([c]) => c === '330')[1], ms, r[0][1]);
    const poly = recs.findIndex((r) => r[0][1] === 'POLYLINE');
    const seqend = recs.findIndex((r, i) => i > poly && r[0][1] === 'SEQEND');
    assert.equal(recs[seqend].find(([c]) => c === '330')[1], recs[poly].find(([c]) => c === '5')[1]);
  });

  it('writes 3D polylines (flag 8, closed 9) with their vertices, unchanged coordinates', () => {
    assert.equal(groups(0, 'POLYLINE'), 2);
    assert.equal(groups(70, '8'), 1);
    assert.equal(groups(70, '9'), 1);
    assert.equal(groups(0, 'VERTEX'), 6);
    assert.equal(groups(0, 'SEQEND'), 2);
    assert.equal(groups(100, 'AcDb3dPolylineVertex'), 6);
    // x of P: line start, both polyline starts, the closed one's 3rd vertex, circle centre, point
    assert.equal(groups(10, '-487300.5560'), 6);
    // y of P (group 20): line start (its end is group 21), 2 vertices of each polyline, circle, point
    assert.equal(groups(20, '-1212548.9760'), 7);
    assert.equal(groups(21, '-1212548.9760'), 1);
    assert.equal(groups(0, 'LINE'), 1);
    assert.equal(groups(0, 'CIRCLE'), 1);
    assert.equal(groups(40, '2.5000'), 1);
    assert.equal(groups(0, 'POINT'), 1);
    assert.ok(dxf.includes('$EXTMIN\r\n 10\r\n-487300.5560\r\n 20\r\n-1212548.9760'));
  });

  it('encodes Slovak letters in Windows-1250', () => {
    assert.deepEqual([...encodeCp1250('ľščťžýáíéúäôňďŕĺ')], [0xbe, 0x9a, 0xe8, 0x9d, 0x9e, 0xfd, 0xe1, 0xed, 0xe9, 0xfa, 0xe4, 0xf4, 0xf2, 0xef, 0xe0, 0xe5]);
    assert.deepEqual([...encodeCp1250('ĽŠČŤŽÝÁÍÉÚÄÔŇĎŔĹ')], [0xbc, 0x8a, 0xc8, 0x8d, 0x8e, 0xdd, 0xc1, 0xcd, 0xc9, 0xda, 0xc4, 0xd4, 0xd2, 0xcf, 0xc0, 0xc5]);
    assert.deepEqual([...encodeCp1250('A ?€')], [0x41, 0x20, 0x3f, 0x80]);
  });
});

describe('export downloads', () => {
  let inst; let t;
  before(async () => { inst = await startInstance(); t = await teamProject(inst, 'Hlavná ulica', { workerAreas: true }); });
  after(() => inst.close());

  it('serves TXT and DXF as attachments; a worker gets only their own drawing', async () => {
    const zero = (await t.master.get(`/api/projects/${t.project.id}/layers`)).data[0].id;
    const add = (who, code) => who.post(`/api/projects/${t.project.id}/entities`, { layerId: zero, type: 'point', geometry: { p: P }, props: { code } });
    await add(t.jano, '618');
    await add(t.eva, '527');
    const m = await t.master.get(`/api/projects/${t.project.id}/export.txt`, { raw: true });
    assert.equal(m.status, 200);
    assert.match(m.headers.get('content-disposition'), /^attachment; filename="Hlavna ulica-\d{4}-\d{2}-\d{2}\.txt"; filename\*=UTF-8''Hlavn%C3%A1%20ulica-/);
    assert.equal(await m.text(), '10001 487300.556 1212548.976 266.002 618\r\n20001 487300.556 1212548.976 266.002 527\r\n');
    const w = await t.jano.get(`/api/projects/${t.project.id}/export.txt`, { raw: true });
    assert.equal(await w.text(), '10001 487300.556 1212548.976 266.002 618\r\n');
    const d = await t.master.get(`/api/projects/${t.project.id}/export.dxf`, { raw: true });
    assert.equal(d.status, 200);
    assert.match(d.headers.get('content-disposition'), /\.dxf"/);
    const text = Buffer.from(await d.arrayBuffer()).toString('latin1');
    assert.equal((text.match(/\r\nPOINT\r\n/g) || []).length, 2);
    // The quick menu's 2D export: ?mode=2d, everything at Z = 0.
    const d2 = Buffer.from(await (await t.master.get(`/api/projects/${t.project.id}/export.dxf?mode=2d`, { raw: true })).arrayBuffer()).toString('latin1');
    assert.ok(!d2.includes('266.002'), 'no heights in the 2D file');
    assert.ok(text.includes('266.002'), 'heights in the 3D file');
    assert.equal((await t.master.get(`/api/projects/${t.project.id}/export.dxf?mode=4d`)).status, 400);
    const outsider = await (await import('./helpers.js')).client(inst.base).get(`/api/projects/${t.project.id}/export.txt`);
    assert.equal(outsider.status, 401);
  });

  it('layers.dxf: an empty DXF with just the layers this person sees (to start a drawing in AutoCAD)', async () => {
    const pid = t.project.id;
    assert.equal((await t.master.post(`/api/projects/${pid}/layers`, { name: 'obrubnik', color: 3, linetype: 'DASHED' })).status, 201);
    assert.equal((await t.jano.post(`/api/projects/${pid}/layers`, { name: 'jano_skica', color: 2 })).status, 201);
    assert.equal((await t.eva.post(`/api/projects/${pid}/layers`, { name: 'eva_skica', color: 4 })).status, 201);
    const get = async (who) => {
      const r = await who.get(`/api/projects/${pid}/layers.dxf`, { raw: true });
      assert.equal(r.status, 200);
      assert.match(r.headers.get('content-disposition'), /-layers-\d{4}-\d{2}-\d{2}\.dxf"/);
      return Buffer.from(await r.arrayBuffer()).toString('latin1');
    };
    const layer = (name) => `\r\n  2\r\n${name}\r\n`;
    const jano = await get(t.jano);
    assert.ok(jano.includes(layer('0')) && jano.includes(layer('obrubnik')) && jano.includes('jano_skica'));
    assert.ok(!jano.includes('eva_skica'), "another worker's personal layer stays out");
    // Empty: the points drawn above are not in it.
    assert.equal((jano.match(/\r\nPOINT\r\n/g) || []).length, 0);
    assert.ok(jano.includes('\r\nENTITIES\r\n'));
    const master = await get(t.master);
    assert.ok(master.includes('eva_skica') && master.includes('jano_skica'));
    const outsider = await (await import('./helpers.js')).client(inst.base).get(`/api/projects/${pid}/layers.dxf`);
    assert.equal(outsider.status, 401);
  });
});

describe('export options', () => {
  const ent = (layer, type, geometry, props = {}) => ({ layer, type, geometry, props });
  const layers = [{ name: '0', color: 7 }, { name: 'body', color: 1 }];
  const drawing = [
    ent('0', 'polyline', { v: [P, [P[0] + 1, P[1], P[2] + 1], [P[0] + 1, P[1] + 1, P[2] + 2]], closed: true }),
    ent('0', 'line', { a: P, b: [P[0] + 3, P[1], P[2] + 1] }),
    ent('body', 'point', { p: P }, { number: 10001, code: '618' }),
  ];
  const texts = (dxf) => {
    const l = dxf.split('\r\n'); const out = [];
    for (let i = 0; i + 1 < l.length; i += 2) if (l[i].trim() === '0' && l[i + 1] === 'TEXT') {
      let j = i + 2; const g = {};
      for (; j + 1 < l.length && l[j].trim() !== '0'; j += 2) g[l[j].trim()] = l[j + 1];
      out.push(g);
    }
    return out;
  };

  it('2D: everything at Z = 0, lines and polylines as plain 2D polylines (LWPOLYLINE, x and y only)', async () => {
    const { readDxfEntities } = await import('../lib/importdxf.js');
    const dxf = toDxf({ layers, entities: drawing, mode: '2d' });
    assert.equal((dxf.match(/\r\nLWPOLYLINE\r\n/g) || []).length, 2);
    assert.ok(!dxf.includes('AcDb3dPolyline'));
    assert.ok(!/\r\nLINE\r\n/.test(dxf), 'no LINE entities (they carry Z)');
    const back = readDxfEntities(dxf).entities;
    assert.deepEqual(back.map((e) => e.type), ['polyline', 'polyline', 'point']);
    assert.deepEqual(back[0].geometry, { v: [[P[0], P[1], 0], [P[0] + 1, P[1], 0], [P[0] + 1, P[1] + 1, 0]], closed: true });
    assert.deepEqual(back[1].geometry, { v: [[P[0], P[1], 0], [P[0] + 3, P[1], 0]], closed: false });
    assert.equal(back[2].geometry.p[2], 0);
  });

  it('3D (the default) keeps heights when read back', async () => {
    const { readDxfEntities } = await import('../lib/importdxf.js');
    const back = readDxfEntities(toDxf({ layers, entities: drawing })).entities;
    assert.deepEqual(back[0].geometry.v[2], [P[0] + 1, P[1] + 1, P[2] + 2]);
  });

  it('point labels as TEXT on the point\'s layer: number, height, code, each optional', () => {
    const all = texts(toDxf({ layers, entities: drawing, labels: { number: true, height: true, code: true }, textHeight: 0.5 }));
    assert.deepEqual(all.map((g) => g['1']), ['10001', '266.002', '618']);
    assert.ok(all.every((g) => g['8'] === 'body' && g['40'] === '0.5000'));
    assert.ok(Number(all[0]['10']) > P[0], 'beside the point, not on it');
    assert.deepEqual(texts(toDxf({ layers, entities: drawing, labels: { number: false, height: true, code: false } })).map((g) => g['1']), ['266.002']);
    assert.equal(texts(toDxf({ layers, entities: drawing })).length, 0, 'no labels unless asked');
  });

  it('TXT: other separators', () => {
    assert.equal(toTxt([{ number: 1, code: '618', p: P }], 'semicolon'), '1;487300.556;1212548.976;266.002;618\r\n');
    assert.equal(toTxt([{ number: 1, code: '', p: P }], 'tab'), '1\t487300.556\t1212548.976\t266.002\r\n');
  });
});

describe('export with options (route)', () => {
  let inst; let t; let zero; let other;
  const pid = () => t.project.id;
  const exp = (body) => t.master.post(`/api/projects/${pid()}/export`, body);
  before(async () => {
    inst = await startInstance();
    t = await teamProject(inst, undefined, { workerAreas: true });
    zero = (await t.master.get(`/api/projects/${pid()}/layers`)).data[0].id;
    other = (await t.master.post(`/api/projects/${pid()}/layers`, { name: 'Budovy', color: 3 })).data.id;
    await t.master.post(`/api/projects/${pid()}/entities/batch`, { items: [
      { layerId: zero, type: 'point', geometry: { p: P }, props: { code: '618' } },
      { layerId: other, type: 'point', geometry: { p: [P[0] + 1, P[1], P[2]] } },
      { layerId: other, type: 'polyline', geometry: { v: [P, [P[0] + 1, P[1], P[2] + 1]], closed: false } },
    ] });
  });
  after(() => inst.close());

  it('TXT of chosen layers with a separator, as a download', async () => {
    const r = await exp({ format: 'txt', layerIds: [zero], separator: 'semicolon' });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition'), /attachment; filename=".*\.txt"/);
    assert.equal(r.data.trim().split('\r\n').length, 1);
    assert.match(r.data, /^\d+;487300\.556;1212548\.976;266\.002;618/);
  });

  it('DXF 2D of the selected objects only, with labels', async () => {
    const all = (await t.master.get(`/api/projects/${pid()}/entities`)).data;
    const poly = all.find((e) => e.type === 'polyline');
    const r = await exp({ format: 'dxf', ids: [poly.id], mode: '2d', labels: { number: true, height: true, code: true } });
    assert.equal(r.status, 200);
    assert.ok(r.data.includes('LWPOLYLINE'));
    assert.ok(!r.data.includes('\r\nPOINT\r\n'), 'only the selection');
  });

  it('refuses an unknown format', async () => {
    assert.equal((await exp({ format: 'pdf' })).status, 400);
  });
});

describe('points are visible in AutoCAD', () => {
  it('sets $PDMODE to a circle with a cross and $PDSIZE from the text height', () => {
    const dxf = toDxf({ layers: [{ name: '0', color: 7 }], entities: [], textHeight: 0.5 });
    assert.ok(dxf.includes('$PDMODE\r\n 70\r\n34\r\n'), 'circle with a cross');
    assert.ok(dxf.includes('$PDSIZE\r\n 40\r\n0.4000\r\n'), 'absolute size: 0.8 × text height');
  });
});

describe('2D DXF: pieces that meet end to end become one polyline', () => {
  const X = -487300, Y = -1212548;
  const at = (x, y) => [X + x, Y + y, 0];
  const line = (layer, a, b) => ({ layer, type: 'line', geometry: { a, b }, props: {} });
  const poly = (layer, v, closed = false, props = {}) => ({ layer, type: 'polyline', geometry: { v, closed }, props });
  const lines = (r) => r.map((e) => ({ v: (e.type === 'line' ? [e.geometry.a, e.geometry.b] : e.geometry.v).map((p) => [p[0] - X, p[1] - Y]), closed: !!e.geometry.closed }));

  it('joins a chain whatever the direction each piece was drawn in', () => {
    const r = joinPieces([line('0', at(0, 0), at(1, 0)), poly('0', [at(2, 0), at(2, 1), at(1, 0)]), line('0', at(3, 3), at(2, 0))]);
    assert.deepEqual(lines(r), [{ v: [[0, 0], [1, 0], [2, 1], [2, 0], [3, 3]], closed: false }]);
  });

  it('a chain that comes back to its start is closed', () => {
    const r = joinPieces([line('0', at(0, 0), at(1, 0)), line('0', at(1, 0), at(1, 1)), line('0', at(0, 0), at(1, 1))]);
    assert.deepEqual(lines(r), [{ v: [[0, 0], [1, 0], [1, 1]], closed: true }]);
  });

  it('a single polyline drawn back to its first point is written closed', () => {
    const r = joinPieces([poly('0', [at(0, 0), at(1, 0), at(1, 1), at(0, 0)])]);
    assert.deepEqual(lines(r), [{ v: [[0, 0], [1, 0], [1, 1]], closed: true }]);
  });

  it('three ends meeting at one spot are left apart there (which belong together is a guess)', () => {
    const r = joinPieces([line('0', at(0, 0), at(1, 0)), line('0', at(1, 0), at(2, 0)), line('0', at(1, 0), at(1, 1))]);
    assert.equal(lines(r).length, 3);
  });

  it('pieces on different layers, closed polylines and measurements are not joined', () => {
    const r = joinPieces([line('0', at(0, 0), at(1, 0)), line('body', at(1, 0), at(2, 0)),
      poly('0', [at(2, 0), at(3, 0), at(3, 1)], true), poly('0', [at(0, 0), at(0, 5)], false, { measure: true })]);
    assert.equal(lines(r).length, 4);
  });

  it('the 2D export writes the joined polyline', () => {
    const dxf = toDxf({ layers: [{ name: '0', color: 7 }], mode: '2d', entities: [
      { layer: '0', type: 'line', geometry: { a: [X, Y, 5], b: [X + 1, Y, 6] }, props: {} },
      { layer: '0', type: 'line', geometry: { a: [X + 1, Y, 7], b: [X + 2, Y, 8] }, props: {} }] });
    assert.equal((dxf.match(/\r\nLWPOLYLINE\r\n/g) || []).length, 1);
  });
});
