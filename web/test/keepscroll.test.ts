import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { restoreScroll, scrollState } from '../src/keepscroll.ts';

type N = { className: string; scrollTop: number; children: N[] };
const n = (className: string, scrollTop = 0, children: N[] = []): N => ({ className, scrollTop, children });

describe('keeping the scroll position when a panel is drawn again', () => {
  it('puts every scrolled list back where it was, matched by its class and its order', () => {
    const before = n('panel', 0, [n('panel-toolbar'), n('display-body', 340, [n('seg'), n('tree', 12)]), n('tree', 50)]);
    const after = n('panel', 0, [n('panel-toolbar'), n('display-body', 0, [n('seg'), n('tree', 0)]), n('tree', 0)]);
    restoreScroll(after, scrollState(before));
    assert.equal(after.children[1].scrollTop, 340);
    assert.equal(after.children[1].children[1].scrollTop, 12);
    assert.equal(after.children[2].scrollTop, 50);
  });

  it('leaves lists that were at the top, or are new, alone', () => {
    const after = n('panel', 0, [n('display-body', 0), n('new-list', 7)]);
    restoreScroll(after, scrollState(n('panel', 0, [n('display-body', 0)])));
    assert.equal(after.children[0].scrollTop, 0);
    assert.equal(after.children[1].scrollTop, 7);
  });
});
