// Importing DXF and TXT into a project: preview, then import with options; one undo step.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startInstance, teamProject } from './helpers.js';

const X = -487300, Y = -1212548;
const DXF = ['0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', '2',
  '0', 'LAYER', '2', 'Obrubník', '70', '0', '62', '1', '6', 'CONTINUOUS',
  '0', 'LAYER', '2', 'Budovy', '70', '0', '62', '5', '6', 'DASHED', '0', 'ENDTAB', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES',
  '0', 'LINE', '8', 'Obrubník', '10', String(X), '20', String(Y), '30', '0', '11', String(X + 3), '21', String(Y), '31', '0',
  '0', 'LWPOLYLINE', '8', 'Budovy', '90', '3', '70', '1', '10', String(X), '20', String(Y), '10', String(X + 5), '20', String(Y), '10', String(X + 5), '20', String(Y + 5),
  '0', 'POINT', '8', '0', '10', String(X), '20', String(Y), '30', '0',
  '0', 'TEXT', '8', '0', '1', 'ahoj',
  '0', 'ENDSEC', '0', 'EOF'].join('\r\n');
const TXT = '1 487300.000 1212548.000 266.500 618\r\n2 487301.000 1212548.000 266.600 527\r\nP7 487302 1212548 266.7\r\nzle riadok\r\n';

describe('import', () => {
  let inst; let t;
  const pid = () => t.project.id;
  const form = (name, text, fields = {}) => {
    const f = new FormData();
    f.append('file', new Blob([text]), name);
    for (const [k, v] of Object.entries(fields)) f.append(k, String(v));
    return f;
  };
  const ents = async (who) => (await who.get(`/api/projects/${pid()}/entities`)).data;
  const layers = async (who) => (await who.get(`/api/projects/${pid()}/layers`)).data;

  before(async () => { inst = await startInstance(); t = await teamProject(inst, undefined, { workerAreas: true }); });
  after(() => inst.close());

  it('previews a DXF: counts, its layers, what is skipped, that it is flat', async () => {
    const r = await t.master.post(`/api/projects/${pid()}/import/preview`, form('plan.dxf', DXF));
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.kind, 'dxf');
    assert.deepEqual(r.data.counts, { line: 1, polyline: 1, point: 1 });
    assert.deepEqual(r.data.skipped, { TEXT: 1 });
    assert.equal(r.data.flat, true);
    assert.deepEqual(r.data.layers.map((l) => [l.name, l.count, l.exists]), [['0', 1, true], ['Budovy', 1, false], ['Obrubník', 1, false]]);
  });

  it('imports a DXF keeping its layers (made from its layer table), lifted to a height, as one undo step', async () => {
    const r = await t.master.post(`/api/projects/${pid()}/import`, form('plan.dxf', DXF, { layerMode: 'keep', height: '250.5' }));
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.created, 3);
    const ls = await layers(t.master);
    const budovy = ls.find((l) => l.name === 'Budovy');
    assert.equal(budovy.color, 5);
    assert.equal(budovy.linetype, 'DASHED');
    assert.equal(budovy.ownerId, null, 'a master makes project layers');
    const mine = await ents(t.master);
    const poly = mine.find((e) => e.type === 'polyline');
    assert.equal(poly.layerId, budovy.id);
    assert.ok(poly.geometry.v.every((v) => v[2] === 250.5));
    assert.equal(poly.geometry.closed, true);
    assert.ok(mine.find((e) => e.type === 'point').props.number > 0, 'DXF points get numbers');
    assert.equal((await t.master.post(`/api/projects/${pid()}/undo`, {})).status, 200);
    assert.equal((await ents(t.master)).length, 0, 'one undo takes the whole import back');
  });

  it('imports everything onto one chosen layer', async () => {
    const zero = (await layers(t.master)).find((l) => l.name === '0');
    const r = await t.master.post(`/api/projects/${pid()}/import`, form('plan.dxf', DXF, { layerMode: 'one', layerId: zero.id }));
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.ok((await ents(t.master)).every((e) => e.layerId === zero.id));
    await t.master.post(`/api/projects/${pid()}/undo`, {});
  });

  it('a worker importing a DXF gets personal layers for missing ones', async () => {
    // (layers made by an import stay after its undo, so this file brings a new one)
    const r = await t.eva.post(`/api/projects/${pid()}/import`, form('plan.dxf', DXF.replaceAll('Budovy', 'Plot'), { layerMode: 'keep' }));
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const own = (await layers(t.eva)).filter((l) => l.ownerId != null);
    assert.deepEqual(own.map((l) => l.name), ['Plot']);
    await t.eva.post(`/api/projects/${pid()}/undo`, {});
  });

  it('previews and imports TXT points: numbers kept, codes, bad lines listed', async () => {
    const pv = await t.jano.post(`/api/projects/${pid()}/import/preview`, form('body.txt', TXT));
    assert.equal(pv.status, 200, JSON.stringify(pv.data));
    assert.equal(pv.data.kind, 'txt');
    assert.equal(pv.data.count, 3);
    assert.deepEqual(pv.data.errors.map((e) => e.line), [4]);
    assert.equal(pv.data.sample[0].p[0], -487300);
    const zero = (await layers(t.jano)).find((l) => l.name === '0');
    const r = await t.jano.post(`/api/projects/${pid()}/import`, form('body.txt', TXT, { layerMode: 'one', layerId: zero.id }));
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const pts = (await ents(t.jano)).filter((e) => e.type === 'point');
    assert.deepEqual(pts.map((e) => e.props.number).slice(0, 2), [1, 2]);
    assert.deepEqual(pts.map((e) => e.props.code), ['618', '527', '']);
    assert.ok(pts[2].props.number > 10000, 'a name that is no number gets one from the block');
    assert.deepEqual(pts[0].geometry.p, [-487300, -1212548, 266.5]);
  });

  it('refuses other files, a missing file and someone else\'s personal layer', async () => {
    assert.equal((await t.jano.post(`/api/projects/${pid()}/import/preview`, form('x.pdf', 'x'))).status, 400);
    assert.equal((await t.jano.post(`/api/projects/${pid()}/import/preview`, new FormData())).status, 400);
    const evas = (await layers(t.master)).find((l) => l.ownerId != null && l.name === 'Plot');
    assert.ok(evas);
    assert.equal((await t.jano.post(`/api/projects/${pid()}/import`, form('body.txt', TXT, { layerMode: 'one', layerId: evas.id }))).status, 403);
  });

  it('renumbers points whose numbers exist already when asked, keeps them otherwise', async () => {
    const zero = (await layers(t.eva)).find((l) => l.name === '0');
    const TWO = ['501 487300 1212548 266', '502 487301 1212548 266', '502 487302 1212548 266'].join('\n');
    assert.equal((await t.eva.post(`/api/projects/${pid()}/import`, form('a.txt', TWO, { layerMode: 'one', layerId: zero.id }))).status, 201);
    const r = await t.eva.post(`/api/projects/${pid()}/import`, form('a.txt', TWO, { layerMode: 'one', layerId: zero.id, renumber: 'yes' }));
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.renumbered, 3);
    const nums = (await ents(t.eva)).filter((e) => e.type === 'point').map((e) => e.props.number);
    assert.equal(new Set(nums.filter((n) => n > 10000)).size, 3, 'three new numbers from the block');
    assert.deepEqual(nums.filter((n) => n < 10000).sort(), [501, 502, 502], 'the first import kept the numbers of its file');
  });
});
