import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { columnOf, defaultColumns, isLegacyLayout } from '../src/docklayout.ts';

describe('docked layout', () => {
  it('a saved layout with floating boxes (from before docking), or without the 3D view, is replaced', () => {
    assert.equal(isLegacyLayout({ grid: {}, panels: { viewport: {} }, floatingGroups: [{ data: {} }] }), true);
    assert.equal(isLegacyLayout({ grid: {}, panels: { layers: {} } }), true);
    assert.equal(isLegacyLayout(null), true);
    assert.equal(isLegacyLayout('x'), true);
    assert.equal(isLegacyLayout({ grid: {}, panels: { viewport: {}, layers: {} }, floatingGroups: [] }), false);
    assert.equal(isLegacyLayout({ grid: {}, panels: { viewport: {} } }), false);
  });
  it('masters: Project over Layers | Areas on the left, Properties over Point cloud | CAD | Tool on the right', () => {
    assert.deepEqual(defaultColumns(true), {
      left: [['project'], ['layers', 'areas']],
      right: [['properties'], ['display', 'cad', 'tool']],
    });
  });
  it('workers (no Project, no Areas): Layers alone on the left', () => {
    assert.deepEqual(defaultColumns(false), { left: [['layers']], right: [['properties'], ['display', 'cad', 'tool']] });
  });
  it('knows which column and group a panel belongs to (to reopen it there)', () => {
    assert.deepEqual(columnOf('areas', true), { side: 'left', group: ['layers', 'areas'] });
    assert.deepEqual(columnOf('tool', false), { side: 'right', group: ['display', 'cad', 'tool'] });
    assert.equal(columnOf('viewport', true), null);
  });
});
