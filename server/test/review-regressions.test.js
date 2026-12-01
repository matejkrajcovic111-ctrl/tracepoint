// Regressions from the step 2a review: undo chains, undo onto a deleted layer, point codes, the bin around
// cleanings, purged projects and concurrent restores, DXF code pages, unique DXF layer names, big DXF exports.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { decodeDxf, readDxfLayers } from '../lib/dxflayers.js';
import { dxfLayerNames, encodeCp1250, toDxf } from '../lib/export.js';
import { lasBytes, startInstance, teamProject, waitFor, writeTinyOctree } from './helpers.js';

const P = [-487300.556, -1212548.976, 266.002];

let gate = null; // while set, the fake converter waits for it
const run = async ({ files, out }) => {
  if (gate) await gate.promise;
  writeTinyOctree(out);
  if (files.some((f) => /cleaned(-\d+)?\.las$/.test(f))) { // the cleaned LAS parts (parallel.js)
    const p = path.join(out, 'metadata.json');
    fs.writeFileSync(p, JSON.stringify({ ...JSON.parse(fs.readFileSync(p, 'utf8')), points: 10 }));
  }
};
const openGate = () => { let release; const promise = new Promise((r) => { release = r; }); gate = { promise, release }; };

describe('step 2a review regressions', () => {
  let inst; let t; let zero; let m;
  const pid = () => t.project.id;
  const undo = (who) => who.post(`/api/projects/${pid()}/undo`, {});
  const redo = (who) => who.post(`/api/projects/${pid()}/redo`, {});
  const live = async (who, id) => (await who.get(`/api/projects/${pid()}/entities`)).data.find((e) => e.id === id);

  async function projectWithScan(name) {
    const p = (await m.post('/api/projects', { name })).data;
    const form = new FormData();
    form.append('files', new Blob([lasBytes()]), 'a.las');
    const s = (await m.post(`/api/projects/${p.id}/scans`, form)).data;
    await waitFor(async () => (await m.get(`/api/scans/${s.id}`)).data.status === 'ready');
    return { p, s };
  }
  async function cleaned(name) {
    const { p, s } = await projectWithScan(name);
    const before = (await m.get(`/api/scans/${s.id}`)).data.pointCount;
    const box = { center: [-487500 + 9.5, -1212700 + 10, 255], size: [10, 2, 2], yaw: 0 };
    assert.equal((await m.post(`/api/projects/${p.id}/clean`, { box, mode: 'keep', scanIds: [s.id] })).status, 201);
    assert.equal((await m.post(`/api/projects/${p.id}/deletions/apply`, {})).status, 202);
    await waitFor(async () => (await m.get(`/api/scans/${s.id}`)).data.pointCount === 10);
    const item = (await m.get('/api/trash')).data.items.find((i) => i.kind === 'scan-before-clean' && i.scanId === s.id);
    return { p, s, before, item };
  }

  before(async () => {
    inst = await startInstance({ run });
    t = await teamProject(inst, undefined, { workerAreas: true });
    m = t.master;
    zero = (await m.get(`/api/projects/${pid()}/layers`)).data[0].id;
  });
  after(() => inst.close());

  it('undoes and redoes two own operations on one object in turn', async () => {
    const a = (await t.jano.post(`/api/projects/${pid()}/entities`, { layerId: zero, type: 'point', geometry: { p: P }, props: { code: '1' } })).data;
    assert.equal((await t.jano.del(`/api/entities/${a.id}`)).status, 200);
    assert.equal((await undo(t.jano)).status, 200);
    assert.ok(await live(t.jano, a.id), 'the delete is undone');
    const u2 = await undo(t.jano);
    assert.equal(u2.status, 200, JSON.stringify(u2.data));
    assert.equal(await live(t.jano, a.id), undefined, 'the create is undone');
    assert.equal((await redo(t.jano)).status, 200);
    assert.ok(await live(t.jano, a.id), 'redo brings the create back first');
    assert.equal((await redo(t.jano)).status, 200);
    assert.equal(await live(t.jano, a.id), undefined, 'then the delete');

    const l = (await t.eva.post(`/api/projects/${pid()}/entities`, { layerId: zero, type: 'line', geometry: { a: P, b: [P[0] + 1, P[1], P[2]] } })).data;
    assert.equal((await t.eva.patch(`/api/entities/${l.id}`, { version: l.version, geometry: { a: P, b: [P[0] + 2, P[1], P[2]] } })).status, 200);
    assert.equal((await undo(t.eva)).status, 200);
    assert.equal((await live(t.eva, l.id)).geometry.b[0], P[0] + 1);
    assert.equal((await undo(t.eva)).status, 200);
    assert.equal(await live(t.eva, l.id), undefined);
    assert.equal((await redo(t.eva)).status, 200);
    assert.equal((await redo(t.eva)).status, 200);
    assert.equal((await live(t.eva, l.id)).geometry.b[0], P[0] + 2);
  });

  it('still refuses to undo past someone else\'s change in the chain', async () => {
    const a = (await t.jano.post(`/api/projects/${pid()}/entities`, { layerId: zero, type: 'circle', geometry: { c: P, r: 1 } })).data;
    const b = (await t.jano.patch(`/api/entities/${a.id}`, { version: a.version, geometry: { c: P, r: 2 } })).data;
    assert.equal((await m.patch(`/api/entities/${a.id}`, { version: b.version, geometry: { c: P, r: 3 } })).status, 200);
    assert.equal((await undo(t.jano)).status, 409);
  });

  it('refuses, not crashes, an undo onto a layer deleted since', async () => {
    const la = (await m.post(`/api/projects/${pid()}/layers`, { name: 'A1' })).data;
    const lb = (await m.post(`/api/projects/${pid()}/layers`, { name: 'B1' })).data;
    const e = (await m.post(`/api/projects/${pid()}/entities`, { layerId: la.id, type: 'circle', geometry: { c: P, r: 1 } })).data;
    assert.equal((await m.patch(`/api/entities/${e.id}`, { version: e.version, layerId: lb.id })).status, 200);
    assert.equal((await m.del(`/api/layers/${la.id}`)).status, 200);
    const u = await undo(m);
    assert.equal(u.status, 409);
    assert.match(u.data.error, /layer/i);
  });

  it('refuses point codes with spaces or line breaks (they would break the TXT columns)', async () => {
    for (const code of ['6 18', '61\n8', '6\t1', '1\r\n99999']) {
      const r = await t.jano.post(`/api/projects/${pid()}/entities`, { layerId: zero, type: 'point', geometry: { p: P }, props: { code } });
      assert.equal(r.status, 400, JSON.stringify(code));
    }
    const ok = await t.jano.post(`/api/projects/${pid()}/entities`, { layerId: zero, type: 'point', geometry: { p: P }, props: { code: ' 618 ' } });
    assert.equal(ok.status, 201);
    assert.equal(ok.data.props.code, '618');
  });

  it('restores a "before cleaning" octree only together with its project from the bin', async () => {
    const { p, s, before, item } = await cleaned('C1');
    assert.equal((await m.del(`/api/projects/${p.id}`, { confirmName: 'C1' })).status, 200);
    const r1 = await m.post(`/api/trash/${item.id}/restore`, {});
    assert.equal(r1.status, 409);
    assert.equal(r1.data.code, 'project-in-bin');
    const r2 = await m.post(`/api/trash/${item.id}/restore`, { withProject: true });
    assert.equal(r2.status, 200, JSON.stringify(r2.data));
    assert.equal((await m.get(`/api/scans/${s.id}`)).data.pointCount, before);
    assert.ok((await m.get('/api/projects')).data.some((x) => x.id === p.id));
    assert.equal((await m.get(`/data/scans/${s.id}/metadata.json`, { raw: true })).status, 200);
    const left = (await m.get('/api/trash')).data.items.filter((i) => i.projectId === p.id);
    assert.deepEqual(left.map((i) => i.kind), ['scan-before-clean'], 'only the swapped-out "after cleaning" octree stays');
    assert.match(left[0].label, /after cleaning$/);
  });

  it('does not delete a project while one of its scans converts', async () => {
    openGate();
    const p = (await m.post('/api/projects', { name: 'Busy' })).data;
    const form = new FormData();
    form.append('files', new Blob([lasBytes()]), 'a.las');
    const s = (await m.post(`/api/projects/${p.id}/scans`, form)).data;
    const r = await m.del(`/api/projects/${p.id}`, { confirmName: 'Busy' });
    gate.release(); gate = null;
    assert.equal(r.status, 409);
    await waitFor(async () => (await m.get(`/api/scans/${s.id}`)).data.status === 'ready');
  });

  it('does not bring a project back through its scan once the project was deleted for good', async () => {
    const { p, s } = await projectWithScan('C2');
    assert.equal((await m.del(`/api/scans/${s.id}`)).status, 200);
    assert.equal((await m.del(`/api/projects/${p.id}`, { confirmName: 'C2' })).status, 200);
    const items = (await m.get('/api/trash')).data.items;
    const proj = items.find((i) => i.kind === 'project' && i.projectId === p.id);
    const scanItem = items.find((i) => i.kind === 'scan' && i.scanId === s.id);
    assert.equal((await m.del(`/api/trash/${proj.id}`)).status, 200);
    const after = (await m.get('/api/trash')).data.items;
    assert.ok(!after.some((i) => i.projectId === p.id), 'the project\'s other items go with it');
    assert.equal((await m.post(`/api/trash/${scanItem.id}/restore`, { withProject: true })).status, 404);
    assert.ok(!(await m.get('/api/projects')).data.some((x) => x.id === p.id));
  });

  it('runs two restores of the same item one after the other, losing nothing', async () => {
    const { s, item } = await cleaned('C3');
    const rs = await Promise.all([1, 2].map(() => m.post(`/api/trash/${item.id}/restore`, {})));
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 404]);
    assert.equal((await m.get(`/data/scans/${s.id}/metadata.json`, { raw: true })).status, 200);
    assert.equal((await m.get('/api/trash')).data.items.filter((i) => i.scanId === s.id).length, 1, 'one "after cleaning" item');
  });

  it('imports Slovak layer names from a Windows-1250 DXF', async () => {
    const bytes = encodeCp1250(toDxf({ layers: [{ name: '0', color: 7 }, { name: 'Obrubník', color: 1 }], entities: [] }));
    const form = new FormData();
    form.append('file', new Blob([bytes]), 'vrstvy.dxf');
    const r = await m.post(`/api/projects/${pid()}/layers/import`, form);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.ok((await m.get(`/api/projects/${pid()}/layers`)).data.some((l) => l.name === 'Obrubník'));
  });

  it('writes each layer once in the master\'s DXF, personal ones under their owner', async () => {
    await m.post(`/api/projects/${pid()}/layers`, { name: 'KANAL' });
    const jl = (await t.jano.post(`/api/projects/${pid()}/layers`, { name: 'kanal' })).data;
    await t.jano.post(`/api/projects/${pid()}/entities`, { layerId: jl.id, type: 'circle', geometry: { c: P, r: 1 } });
    const dxf = (await m.get(`/api/projects/${pid()}/export.dxf`, { raw: true }));
    const text = Buffer.from(await dxf.arrayBuffer()).toString('latin1');
    const names = readDxfLayers(text).map((l) => l.name.toLowerCase());
    assert.equal(new Set(names).size, names.length, names.join(','));
    assert.ok(names.includes('jano_kanal'));
    assert.match(text, /\r\nCIRCLE\r\n(?:.*\r\n){0,8}? {2}8\r\njano_kanal\r\n/);
  });
});

describe('DXF details', () => {
  it('decodes old DXFs by their code page and UTF-8 ones as UTF-8', () => {
    const old = encodeCp1250(toDxf({ layers: [{ name: 'Obrubník ľščťž', color: 1 }], entities: [] }));
    assert.equal(readDxfLayers(decodeDxf(old)).map((l) => l.name).join('|'), '0|Obrubník ľščťž');
    const utf = Buffer.from('  0\r\nSECTION\r\n  2\r\nHEADER\r\n  9\r\n$ACADVER\r\n  1\r\nAC1032\r\n  0\r\nENDSEC\r\n  0\r\nSECTION\r\n  2\r\nTABLES\r\n  0\r\nTABLE\r\n  2\r\nLAYER\r\n  0\r\nLAYER\r\n  2\r\nOkraj ňúä\r\n 70\r\n0\r\n 62\r\n3\r\n  6\r\nCONTINUOUS\r\n  0\r\nENDTAB\r\n  0\r\nENDSEC\r\n  0\r\nEOF\r\n', 'utf8');
    assert.equal(readDxfLayers(decodeDxf(utf))[0].name, 'Okraj ňúä');
  });

  it('makes layer names unique (any case), valid and Windows-1250 safe', () => {
    assert.deepEqual(dxfLayerNames([
      { name: '0' }, { name: 'KANAL' }, { name: 'kanal', owner: 'jano' }, { name: 'moje', owner: 'jano' },
      { name: 'moje', owner: 'eva' }, { name: 'a/b:c' }, { name: 'jano_MOJE' }, { name: '日本' }, { name: '003_SRAFA STAVBA' },
    ]), ['0', 'KANAL', 'jano_kanal', 'jano_moje', 'eva_moje', 'a_b_c', 'jano_MOJE_2', '__', '003_SRAFA STAVBA']);
  });

  it('exports drawings with hundreds of thousands of vertices', () => {
    const v = Array.from({ length: 100_000 }, (_, i) => [P[0] + i * 0.01, P[1], P[2]]);
    const layers = [{ name: '0', color: 7 }];
    const dxf = toDxf({ layers, entities: [{ layer: '0', type: 'polyline', geometry: { v, closed: false } }, { layer: '0', type: 'polyline', geometry: { v, closed: true } }] });
    assert.ok(dxf.includes('$EXTMAX'));
  });
});
