// Comments and tasks pinned in 3D: anyone in the project adds them and ticks tasks done; the author or a master
// edits or deletes them; others in the project hear of every change.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startInstance, teamProject } from './helpers.js';

const P = [-487300.556, -1212548.976, 266.002];

describe('comments and tasks', () => {
  let inst; let t;
  const url = () => `/api/projects/${t.project.id}/comments`;
  before(async () => { inst = await startInstance(); t = await teamProject(inst, 'Comments'); });
  after(() => inst.close());

  it('a worker pins a comment; everyone in the project lists it with its author', async () => {
    const r = await t.jano.post(url(), { p: P, text: 'Obrubník chýba' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.deepEqual(r.data.p, P);
    assert.equal(r.data.task, false);
    const list = (await t.master.get(url())).data;
    assert.equal(list.length, 1);
    assert.equal(list[0].authorName, 'Jano');
    assert.equal(list[0].text, 'Obrubník chýba');
  });

  it('a task assigned to someone; another member ticks it done (who and when), and opens it again', async () => {
    const users = (await t.master.get('/api/users')).data;
    const eva = users.find((u) => u.username === 'eva');
    const c = (await t.master.post(url(), { p: P, text: 'Zamerať šachtu', task: true, assigneeId: eva.id })).data;
    assert.equal(c.task, true);
    assert.equal(c.assigneeName, 'Eva');
    const done = (await t.jano.patch(`/api/comments/${c.id}`, { done: true })).data;
    assert.equal(done.doneByName, 'Jano');
    assert.ok(done.doneAt);
    const again = (await t.jano.patch(`/api/comments/${c.id}`, { done: false })).data;
    assert.equal(again.doneAt, null);
  });

  it('only the author or a master edits the text or deletes it', async () => {
    const c = (await t.jano.post(url(), { p: P, text: 'moje' })).data;
    assert.equal((await t.eva.patch(`/api/comments/${c.id}`, { text: 'cudzie' })).status, 403);
    assert.equal((await t.eva.del(`/api/comments/${c.id}`)).status, 403);
    assert.equal((await t.jano.patch(`/api/comments/${c.id}`, { text: 'opravené' })).data.text, 'opravené');
    assert.equal((await t.master.del(`/api/comments/${c.id}`)).status, 204);
    assert.ok(!(await t.jano.get(url())).data.some((x) => x.id === c.id));
  });

  it('anyone in the project lists who a task can go to: its members and the masters, names only', async () => {
    const r = await t.jano.get(`/api/projects/${t.project.id}/people`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.map((u) => u.displayName).sort(), ['Eva', 'Jano', 'Matej']);
    assert.deepEqual(Object.keys(r.data[0]).sort(), ['displayName', 'id']);
  });

  it('refuses empty or very long text and a point without three coordinates', async () => {
    assert.equal((await t.jano.post(url(), { p: P, text: '   ' })).status, 400);
    assert.equal((await t.jano.post(url(), { p: P, text: 'x'.repeat(2001) })).status, 400);
    assert.equal((await t.jano.post(url(), { p: [1, 2], text: 'x' })).status, 400);
  });
});
