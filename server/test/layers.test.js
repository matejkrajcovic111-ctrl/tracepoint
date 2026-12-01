// Layers per project (defaults) and per person (personal), the layer library and DXF import.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import fs from 'node:fs';
import { startInstance, teamProject } from './helpers.js';

const dxfForm = (name = 'vzor.dxf') => {
  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(new URL('./fixtures/layers-r12.dxf', import.meta.url))]), name);
  return form;
};

describe('layers', () => {
  let inst; let t;
  before(async () => { inst = await startInstance(); t = await teamProject(inst); });
  after(() => inst.close());
  const names = (list) => list.map((l) => l.name);
  const layers = (who, p = t.project.id) => who.get(`/api/projects/${p}/layers`).then((r) => r.data);

  it('gives a new project the layer 0', async () => {
    const l = await layers(t.master);
    assert.deepEqual(names(l), ['0']);
    assert.equal(l[0].ownerId, null);
    assert.equal(l[0].color, 7);
    assert.equal(l[0].count, 0);
  });

  it('imports the layer table of a DXF (master) and keeps it in the library', async () => {
    assert.equal((await t.jano.post(`/api/projects/${t.project.id}/layers/import`, dxfForm())).status, 403);
    const r = await t.master.post(`/api/projects/${t.project.id}/layers/import`, dxfForm());
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.deepEqual(names(r.data.added), ['obrubník', 'okraj cesty', 'vypnutá']);
    assert.equal(r.data.set.name, 'vzor');
    const all = await layers(t.jano);
    assert.deepEqual(names(all), ['0', 'obrubník', 'okraj cesty', 'vypnutá']);
    assert.equal(all.find((l) => l.name === 'okraj cesty').linetype, 'DASHED');
    const bad = new FormData();
    bad.append('file', new Blob(['AutoCAD Binary DXF\r\n\x1a\x00']), 'b.dxf');
    const refused = await t.master.post(`/api/projects/${t.project.id}/layers/import`, bad);
    assert.equal(refused.status, 400);
    assert.match(refused.data.error, /binary/i);
  });

  it('applies a library set to another project, once', async () => {
    const other = (await t.master.post('/api/projects', { name: 'Druhý' })).data;
    assert.equal((await t.jano.get('/api/layer-sets')).status, 403);
    const set = (await t.master.get('/api/layer-sets')).data.find((s) => s.name === 'vzor');
    assert.ok(set);
    assert.equal(set.layers.length, 4);
    const r1 = await t.master.post(`/api/projects/${other.id}/layers/apply-set`, { setId: set.id });
    assert.equal(r1.status, 200);
    assert.equal(r1.data.added.length, 3);
    const r2 = await t.master.post(`/api/projects/${other.id}/layers/apply-set`, { setId: set.id });
    assert.equal(r2.data.added.length, 0);
    assert.equal((await t.master.patch(`/api/layer-sets/${set.id}`, { name: 'Ulice SK' })).status, 200);
    assert.equal((await t.master.get('/api/layer-sets')).data.find((s) => s.id === set.id).name, 'Ulice SK');
  });

  it('lets a worker add personal layers that only they and masters see', async () => {
    const r = await t.jano.post(`/api/projects/${t.project.id}/layers`, { name: 'moje poznámky', color: 30 });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.notEqual(r.data.ownerId, null);
    assert.ok(!names(await layers(t.eva)).includes('moje poznámky'));
    const seen = (await layers(t.master)).find((l) => l.name === 'moje poznámky');
    assert.equal(seen.ownerName, 'Jano');
    // Eva may use the same name for her own layer, but cannot touch Jano's.
    assert.equal((await t.eva.post(`/api/projects/${t.project.id}/layers`, { name: 'moje poznámky' })).status, 201);
    assert.equal((await t.eva.patch(`/api/layers/${seen.id}`, { color: 1 })).status, 404);
    assert.equal((await t.jano.patch(`/api/layers/${seen.id}`, { color: 1 })).status, 200);
  });

  it('refuses duplicate default names and changes by workers to default layers', async () => {
    assert.equal((await t.master.post(`/api/projects/${t.project.id}/layers`, { name: 'OBRUBNÍK' })).status, 409);
    const l = (await layers(t.master)).find((x) => x.name === 'obrubník');
    assert.equal((await t.jano.patch(`/api/layers/${l.id}`, { color: 2 })).status, 403);
    const ok = await t.master.patch(`/api/layers/${l.id}`, { color: 2, lineweight: 35, description: 'hrany obrubníkov' });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.color, 2);
    assert.equal((await t.master.patch(`/api/layers/${l.id}`, { color: 300 })).status, 400);
  });

  it('never deletes layer 0 or a layer that has drawing on it', async () => {
    const all = await layers(t.master);
    const zero = all.find((x) => x.name === '0');
    assert.equal((await t.master.del(`/api/layers/${zero.id}`)).status, 409);
    const used = all.find((x) => x.name === 'okraj cesty');
    inst.db.prepare("INSERT INTO entities (project_id, layer_id, type, geometry) VALUES (?, ?, 'point', '{}')").run(t.project.id, used.id);
    assert.equal((await t.master.del(`/api/layers/${used.id}`)).status, 409);
    assert.equal((await layers(t.master)).find((x) => x.id === used.id).count, 1);
    const free = all.find((x) => x.name === 'vypnutá');
    assert.equal((await t.master.del(`/api/layers/${free.id}`)).status, 200);
  });

  it('creates layer 0 also for new projects', async () => {
    const p = (await t.master.post('/api/projects', { name: 'Tretí' })).data;
    assert.deepEqual(names(await layers(t.master, p.id)), ['0']);
  });
});
