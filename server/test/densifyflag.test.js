// Denser display per scan: masters choose which scans of a project are shown densified (start page → right-click a
// project); the project tells every viewer which scans those are.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { lasBytes, startInstance, teamProject, waitFor } from './helpers.js';

describe('densified scans of a project', () => {
  let inst; let t; const scans = [];
  const project = async (c = t.master) => (await c.get(`/api/projects/${t.project.id}`)).data;
  before(async () => {
    inst = await startInstance();
    t = await teamProject(inst, 'Hustota');
    for (let i = 0; i < 2; i++) {
      const form = new FormData();
      form.append('files', new Blob([lasBytes()]), `s${i}.las`);
      const s = (await t.master.post(`/api/projects/${t.project.id}/scans`, form)).data;
      await waitFor(async () => (await t.master.get(`/api/scans/${s.id}`)).data.status === 'ready', 5000);
      scans.push(s.id);
    }
  });
  after(() => inst.close());

  it('none at first', async () => {
    assert.deepEqual((await project()).denseScanIds, []);
    assert.equal((await t.master.get(`/api/scans/${scans[0]}`)).data.densify, false);
  });

  it('masters set which scans are densified; everyone who sees the project gets the list', async () => {
    assert.equal((await t.jano.put(`/api/projects/${t.project.id}/densify`, { scanIds: [scans[0]] })).status, 403);
    assert.equal((await t.master.put(`/api/projects/${t.project.id}/densify`, { scanIds: 'x' })).status, 400);
    assert.equal((await t.master.put(`/api/projects/${t.project.id}/densify`, { scanIds: [99999] })).status, 400);
    const r = await t.master.put(`/api/projects/${t.project.id}/densify`, { scanIds: [scans[1]] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual((await project()).denseScanIds, [scans[1]]);
    assert.deepEqual((await project(t.jano)).denseScanIds, [scans[1]]);
    assert.equal((await t.master.get(`/api/scans/${scans[1]}`)).data.densify, true);
    // The list replaces the earlier one: removing works the same way.
    await t.master.put(`/api/projects/${t.project.id}/densify`, { scanIds: [] });
    assert.deepEqual((await project()).denseScanIds, []);
  });
});
