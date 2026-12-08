import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { closedAtStart, columnOf, defaultColumns, isLegacyLayout, layoutPrefKey, toolbarPrefKey } from '../src/docklayout.ts';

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
      left: [['project'], ['layers', 'areas', 'comments']],
      right: [['properties'], ['display', 'cad', 'tool']],
    });
  });
  it('workers (no Project, no Areas): Layers alone on the left', () => {
    assert.deepEqual(defaultColumns(false), { left: [['layers', 'comments']], right: [['properties'], ['display', 'cad', 'tool']] });
  });
  it('knows which column and group a panel belongs to (to reopen it there)', () => {
    assert.deepEqual(columnOf('areas', true), { side: 'left', group: ['layers', 'areas', 'comments'] });
    assert.deepEqual(columnOf('tool', false), { side: 'right', group: ['display', 'cad', 'tool'] });
    assert.equal(columnOf('viewport', true), null);
  });
});

describe('docked layout, the simpler interface', () => {
  it('masters: Project over Layers | Areas; Properties | Tool, with Point cloud | CAD below (closed at the start)', () => {
    assert.deepEqual(defaultColumns(true, false), {
      left: [['project'], ['layers', 'areas', 'comments']],
      right: [['properties', 'tool'], ['display', 'cad']],
    });
    assert.deepEqual(closedAtStart(false), ['display', 'cad']);
  });
  it('workers: Layers alone on the left', () => {
    assert.deepEqual(defaultColumns(false, false).left, [['layers', 'comments']]);
  });
  it('Point cloud reopens under Properties', () => {
    assert.deepEqual(columnOf('display', true, false), { side: 'right', group: ['display', 'cad'] });
  });
  it('classic: all panels open as today, and the classic layout is the one saved until now', () => {
    assert.deepEqual(closedAtStart(true), []);
    assert.deepEqual(defaultColumns(true, true), defaultColumns(true));
    assert.equal(layoutPrefKey(true), 'layout');
    assert.equal(layoutPrefKey(false), 'layout-simple');
  });
});

describe('toolbars per interface', () => {
  it('the classic toolbars are the ones saved until now; the simpler interface keeps its own', () => {
    assert.equal(toolbarPrefKey(true), 'toolbars');
    assert.equal(toolbarPrefKey(false), 'toolbars-simple');
  });
});
