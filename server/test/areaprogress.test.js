// Progress per work area (masters): how much was drawn there, by whom, and when last.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startInstance, teamProject } from './helpers.js';

describe('work area progress', () => {
  let inst; let t; let zero;
  const areas = async (c = t.master) => (await c.get(`/api/projects/${t.project.id}/areas`)).data;
  const point = (c, x, y) => c.post(`/api/projects/${t.project.id}/entities`, { layerId: zero, type: 'point', geometry: { p: [x, y, 1] } });
  before(async () => {
    inst = await startInstance();
    t = await teamProject(inst, 'Postup');
    zero = (await t.master.get(`/api/projects/${t.project.id}/layers`)).data[0].id;
    // Jano's area x 0…1, Eva's x 10…11; each works in their own.
    for (const [u, x] of [['jano', 0], ['eva', 10]]) {
      const r = await t.master.post(`/api/projects/${t.project.id}/areas`, { name: `Oblasť ${u}`, color: '#3b82f6',
        polygon: [[x, 0], [x + 1, 0], [x + 1, 1], [x, 1]], workerId: t.users.find((w) => w.username === u).id });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      t[u].area = r.data.id;
    }
    const a = await point(t.jano, 0.2, 0.2);
    assert.equal(a.status, 201, JSON.stringify(a.data));
    await point(t.jano, 0.4, 0.4);
    await t.jano.patch(`/api/entities/${a.data.id}`, { geometry: { p: [0.3, 0.3, 1] }, version: a.data.version });
    await point(t.eva, 10.5, 0.5);
  });
  after(() => inst.close());

  it('masters see per area: objects by its worker, changes in the last 7 days, the last change, and 14 days of activity', async () => {
    const list = await areas();
    const jano = list.find((a) => a.workerName === 'Jano');
    const eva = list.find((a) => a.workerName === 'Eva');
    assert.equal(jano.objectCount, 2);
    assert.equal(jano.activity.byWorker, 2);
    assert.equal(jano.activity.changes7d, 3);
    assert.equal(jano.activity.lastBy, 'Jano');
    assert.ok(Date.now() - Date.parse(jano.activity.lastAt) < 60_000);
    assert.equal(jano.activity.days.length, 14);
    assert.equal(jano.activity.days[13], 3);
    assert.equal(jano.activity.days.slice(0, 13).reduce((a, b) => a + b, 0), 0);
    assert.equal(eva.activity.changes7d, 1);
    assert.equal(eva.activity.byWorker, 1);
  });

  it('an area nobody has drawn in yet has no last change', async () => {
    const users = (await t.master.get('/api/users')).data;
    const r = await t.master.post(`/api/projects/${t.project.id}/areas`, { name: 'Prázdna', color: '#22c55e',
      polygon: [[20, 0], [21, 0], [21, 1], [20, 1]], workerId: users.find((u) => u.username === 'jano').id });
    assert.equal(r.status, 201);
    const a = (await areas()).find((x) => x.id === r.data.id);
    assert.deepEqual({ ...a.activity, days: a.activity.days.length }, { byWorker: 0, changes7d: 0, lastAt: null, lastBy: null, days: 14 });
  });

  it('workers do not get the activity of their area', async () => {
    for (const a of await areas(t.jano)) assert.equal(a.activity, undefined);
  });
});
