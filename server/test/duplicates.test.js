// The same scan twice in one project is refused, with a message that says which scan is already there.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { lasBytes, startInstance, teamProject, waitFor } from './helpers.js';

function scanForm(name, file = 'tile.laz', bytes = lasBytes()) {
  const f = new FormData();
  if (name !== undefined) f.append('name', name);
  f.append('files', new Blob([bytes]), file);
  return f;
}

describe('duplicate scans', () => {
  let inst, team, first;
  before(async () => {
    inst = await startInstance();
    team = await teamProject(inst, 'Dvojice');
    const up = await team.master.post(`/api/projects/${team.project.id}/scans`, scanForm('motesice2311-2'));
    first = await waitFor(async () => {
      const s = (await team.master.get(`/api/scans/${up.data.id}`)).data;
      return s.status === 'ready' && s;
    });
  });
  after(() => inst.close());

  it('refuses a second scan with the same name (any case), and says so', async () => {
    const r = await team.master.post(`/api/projects/${team.project.id}/scans`, scanForm(' MOTESICE2311-2 ', 'other.laz', Buffer.concat([lasBytes(), Buffer.alloc(9)])));
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'duplicate-scan');
    assert.match(r.data.error, /motesice2311-2/);
  });

  it('refuses the same file (name and size) under another name', async () => {
    const r = await team.master.post(`/api/projects/${team.project.id}/scans`, scanForm('other name'));
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'duplicate-scan');
    assert.match(r.data.error, /tile\.laz/);
  });

  it('takes a different scan, and the same one again once the first is deleted', async () => {
    const ok = await team.master.post(`/api/projects/${team.project.id}/scans`, scanForm('motesice2311-3', 'b.laz'));
    assert.equal(ok.status, 201, JSON.stringify(ok.data));
    assert.equal((await team.master.del(`/api/scans/${first.id}`)).status, 200);
    const again = await team.master.post(`/api/projects/${team.project.id}/scans`, scanForm('motesice2311-2'));
    assert.equal(again.status, 201, JSON.stringify(again.data));
  });

  it('refuses renaming a scan to the name of another', async () => {
    const list = (await team.master.get(`/api/projects/${team.project.id}/scans`)).data;
    const b = list.find((s) => s.name === 'motesice2311-3');
    const r = await team.master.patch(`/api/scans/${b.id}`, { name: 'Motesice2311-2' });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'duplicate-scan');
    assert.equal((await team.master.patch(`/api/scans/${b.id}`, { name: 'motesice2311-3' })).status, 200); // its own name
  });
});
