// The task toolbars (like QGIS): their order and which are switched off, saved per user. A saved state from an older
// version (a toolbar renamed, removed or added since) still gives every toolbar exactly once.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { moveToolbar, normalizeToolbars, toggleToolbar } from '../src/toolbarstate.ts';

const IDS = ['nav', 'draw', 'modify', 'measure', 'cloud', 'project'];

describe('toolbar state', () => {
  it('nothing saved: every toolbar, in the default order, all on', () => {
    assert.deepEqual(normalizeToolbars(undefined, IDS), { order: IDS, hidden: [] });
    assert.deepEqual(normalizeToolbars('junk', IDS), { order: IDS, hidden: [] });
  });

  it('a saved order is kept; unknown ids go, new toolbars are added at the end, duplicates once', () => {
    const s = normalizeToolbars({ order: ['measure', 'gone', 'nav', 'nav', 'draw'], hidden: ['cloud', 'gone', 7] }, IDS);
    assert.deepEqual(s.order, ['measure', 'nav', 'draw', 'modify', 'cloud', 'project']);
    assert.deepEqual(s.hidden, ['cloud']);
  });

  it('move a toolbar before another, or to the end', () => {
    const s = normalizeToolbars(undefined, IDS);
    assert.deepEqual(moveToolbar(s, 'measure', 'nav').order, ['measure', 'nav', 'draw', 'modify', 'cloud', 'project']);
    assert.deepEqual(moveToolbar(s, 'nav', null).order, ['draw', 'modify', 'measure', 'cloud', 'project', 'nav']);
    assert.deepEqual(moveToolbar(s, 'draw', 'draw').order, IDS, 'onto itself: no change');
    assert.deepEqual(moveToolbar(s, 'gone', 'nav').order, IDS, 'unknown: no change');
    assert.deepEqual(s.order, IDS, 'the state passed in is not changed');
  });

  it('switch a toolbar off and on again', () => {
    const s = normalizeToolbars(undefined, IDS);
    const off = toggleToolbar(s, 'draw');
    assert.deepEqual(off.hidden, ['draw']);
    assert.deepEqual(toggleToolbar(off, 'draw').hidden, []);
    assert.deepEqual(s.hidden, []);
  });
});
