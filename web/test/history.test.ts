import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { authorColor, describeChange } from '../src/history/describe.ts';

const s = (o: object = {}) => ({ layerId: 1, geometry: { p: [0, 0, 0] }, props: { code: 'A' }, deleted: false, ...o });

describe('describing a change', () => {
  it('names what changed', () => {
    assert.deepEqual(describeChange({ kind: 'create', before: null, after: s() }), ['history.drawn']);
    assert.deepEqual(describeChange({ kind: 'delete', before: s(), after: s({ deleted: true }) }), ['history.deleted']);
    assert.deepEqual(describeChange({ kind: 'update', before: s({ deleted: true }), after: s() }), ['history.restored']);
    assert.deepEqual(describeChange({ kind: 'update', before: s(), after: s({ layerId: 2, geometry: { p: [1, 0, 0] } }) }), ['history.shape', 'history.layer']);
    assert.deepEqual(describeChange({ kind: 'update', before: s(), after: s({ props: { code: 'B' } }) }), ['history.code']);
    assert.deepEqual(describeChange({ kind: 'update', before: s(), after: s() }), ['history.changed']);
  });
});

describe('author colours', () => {
  it('a person keeps one colour; neighbours differ', () => {
    assert.equal(authorColor(3), authorColor(3));
    assert.notEqual(authorColor(1), authorColor(2));
    assert.match(authorColor(7), /^#[0-9a-f]{6}$/);
    assert.equal(authorColor(null), '#9aa2b3');
  });
});
