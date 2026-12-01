// The drawing's objects in the browser: a change of many objects is one change (one count, one redraw), and the
// visible objects are worked out once per change, not on every call (hover, labels and snapping ask every frame).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EntitySet } from '../src/cad/entityset.ts';

type E = { id: number; layerId: number; version: number; name?: string };
const e = (id: number, layerId = 1, version = 1, name = ''): E => ({ id, layerId, version, name });

describe('EntitySet', () => {
  it('upsert many at once: one change, counts per layer', () => {
    const s = new EntitySet<E>();
    assert.equal(s.upsert([e(1), e(2), e(3, 2)]), true);
    assert.deepEqual([...s.counts()].sort(), [[1, 2], [2, 1]]);
    assert.equal(s.size, 3);
  });

  it('a late (older) version does not replace a newer one; nothing changed then', () => {
    const s = new EntitySet<E>();
    s.upsert([e(1, 1, 3, 'new')]);
    assert.equal(s.upsert([e(1, 1, 2, 'old')]), false);
    assert.equal(s.get(1)?.name, 'new');
  });

  it('remove many: one change; unknown ids are no change', () => {
    const s = new EntitySet<E>();
    s.upsert([e(1), e(2), e(3)]);
    assert.equal(s.remove([1, 3, 99]), true);
    assert.deepEqual([...s.values()].map((x) => x.id), [2]);
    assert.equal(s.remove([42]), false);
  });

  it('the visible list is the same array until something changes', () => {
    const s = new EntitySet<E>();
    s.upsert([e(1, 1), e(2, 2), e(3, 1)]);
    const on = (l: number) => l !== 2;
    const a = s.visible(on);
    assert.deepEqual(a.map((x) => x.id), [1, 3]);
    assert.equal(s.visible(on), a, 'cached');
    s.upsert([e(4, 1)]);
    const b = s.visible(on);
    assert.notEqual(b, a);
    assert.deepEqual(b.map((x) => x.id), [1, 3, 4]);
    s.remove([1]);
    assert.deepEqual(s.visible(on).map((x) => x.id), [3, 4]);
  });

  it('switching a layer on or off makes a new visible list (visibilityChanged)', () => {
    const s = new EntitySet<E>();
    s.upsert([e(1, 1), e(2, 2)]);
    let off = new Set<number>();
    const on = (l: number) => !off.has(l);
    assert.equal(s.visible(on).length, 2);
    off = new Set([2]);
    s.visibilityChanged();
    assert.deepEqual(s.visible(on).map((x) => x.id), [1]);
  });

  it('replaceAll: the objects from the server again', () => {
    const s = new EntitySet<E>();
    s.upsert([e(1), e(2)]);
    s.replaceAll([e(5, 3)]);
    assert.deepEqual([...s.values()].map((x) => x.id), [5]);
    assert.deepEqual([...s.counts()], [[3, 1]]);
  });

  it('25 000 objects: a visible list asked for every frame costs nothing after the first', () => {
    const s = new EntitySet<E>();
    s.upsert(Array.from({ length: 25_000 }, (_, i) => e(i + 1, i % 5)));
    const on = (l: number) => l !== 0;
    s.visible(on);
    const t = performance.now();
    for (let i = 0; i < 1000; i++) s.visible(on);
    assert.ok(performance.now() - t < 20, `${(performance.now() - t).toFixed(1)} ms for 1000 asks`);
  });
});
