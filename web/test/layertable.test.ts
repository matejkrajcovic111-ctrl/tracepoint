import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Layer } from '../src/api.ts';
import { sortLayers, visibleColumns } from '../src/layertable.ts';

const L = (id: number, name: string, o: Partial<Layer> = {}): Layer => ({
  id, projectId: 1, ownerId: null, ownerName: null, name, color: 7, trueColor: null, linetype: 'CONTINUOUS', lineweight: -3,
  description: '', count: 0, ...o,
});
const layers = [L(1, 'obrubnik10'), L(2, '0'), L(3, 'Obrubnik2', { color: 1, linetype: 'DASHED', lineweight: 50, description: 'b' }),
  L(4, 'budova', { color: 3, description: 'a' })];
const state = { on: (id: number) => id !== 3, locked: (id: number) => id === 4 };
const names = (ls: Layer[]) => ls.map((l) => l.name);

describe('layer table sorting (like AutoCAD: click a header)', () => {
  it('by name: layer 0 first, then natural order, case-insensitive (2 before 10)', () => {
    assert.deepEqual(names(sortLayers(layers, 'name', 1, state)), ['0', 'budova', 'Obrubnik2', 'obrubnik10']);
  });
  it('descending keeps layer 0 first', () => {
    assert.deepEqual(names(sortLayers(layers, 'name', -1, state)), ['0', 'obrubnik10', 'Obrubnik2', 'budova']);
  });
  it('by on / lock / colour / linetype / lineweight / description, ties by name', () => {
    assert.deepEqual(names(sortLayers(layers, 'on', 1, state)), ['0', 'Obrubnik2', 'budova', 'obrubnik10']);
    assert.deepEqual(names(sortLayers(layers, 'lock', -1, state)), ['0', 'budova', 'Obrubnik2', 'obrubnik10']);
    assert.deepEqual(names(sortLayers(layers, 'color', 1, state)), ['0', 'Obrubnik2', 'budova', 'obrubnik10']);
    assert.deepEqual(names(sortLayers(layers, 'linetype', -1, state)), ['0', 'Obrubnik2', 'budova', 'obrubnik10']);
    assert.deepEqual(names(sortLayers(layers, 'lineweight', -1, state)), ['0', 'Obrubnik2', 'budova', 'obrubnik10']);
    assert.deepEqual(names(sortLayers(layers, 'description', 1, state)), ['0', 'budova', 'Obrubnik2', 'obrubnik10']);
  });
  it('does not change the list it was given', () => {
    const before = names(layers);
    sortLayers(layers, 'name', -1, state);
    assert.deepEqual(names(layers), before);
  });
});

describe('layer table columns on a narrow panel', () => {
  const always = ['name', 'on', 'lock', 'color'];
  it('all columns from 560 px', () => {
    assert.deepEqual(visibleColumns(600), ['name', 'on', 'lock', 'color', 'linetype', 'lineweight', 'description']);
  });
  it('description goes first, then lineweight, then linetype', () => {
    assert.deepEqual(visibleColumns(500), ['name', 'on', 'lock', 'color', 'linetype', 'lineweight']);
    assert.deepEqual(visibleColumns(400), ['name', 'on', 'lock', 'color', 'linetype']);
    assert.deepEqual(visibleColumns(300), always);
  });
  it('never drops name, on, lock, colour', () => assert.deepEqual(visibleColumns(80), always));
});
