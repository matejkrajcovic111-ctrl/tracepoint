import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterComments, pinState } from '../src/commentlist.ts';

const c = (id: number, o: Partial<{ task: boolean; doneAt: string | null; assigneeId: number | null; authorId: number }>) =>
  ({ id, task: false, doneAt: null, assigneeId: null, authorId: 1, ...o });

describe('comment list', () => {
  const all = [c(1, {}), c(2, { task: true, assigneeId: 7 }), c(3, { task: true, doneAt: '2026-12-08T10:00:00Z', assigneeId: 7 }), c(4, { task: true })];
  it('all; open tasks (not done); my tasks (open, assigned to me); newest first', () => {
    assert.deepEqual(filterComments(all, 'all', 7).map((x) => x.id), [4, 3, 2, 1]);
    assert.deepEqual(filterComments(all, 'open', 7).map((x) => x.id), [4, 2]);
    assert.deepEqual(filterComments(all, 'mine', 7).map((x) => x.id), [2]);
  });
  it('a pin shows a comment, an open task or a done task', () => {
    assert.equal(pinState(all[0]), 'comment');
    assert.equal(pinState(all[1]), 'open');
    assert.equal(pinState(all[2]), 'done');
  });
});
