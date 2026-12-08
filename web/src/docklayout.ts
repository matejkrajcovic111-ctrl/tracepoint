// The docked panel layout: panels sit in columns beside the 3D view (dockview's grid), tabbed within a group,
// moved, split and resized with dockview's own docking. No imports: tested with node --test.

export interface Columns { left: string[][]; right: string[][] }

/**
 * Default columns, groups top → bottom, tabs within a group. Workers have no Project or Areas panel. The simpler
 * interface (classic = false) puts Tool beside Properties and keeps Point cloud and CAD closed at the start
 * (closedAtStart); they still have their place, where they open from the View menu.
 */
export function defaultColumns(isMaster: boolean, classic = true): Columns {
  return {
    left: isMaster ? [['project'], ['layers', 'areas', 'comments']] : [['layers', 'comments']],
    right: classic ? [['properties'], ['display', 'cad', 'tool']] : [['properties', 'tool'], ['display', 'cad']],
  };
}

/** Panels the interface leaves closed when it lays out its default. */
export function closedAtStart(classic: boolean): string[] { return classic ? [] : ['display', 'cad']; }

/** Each interface keeps its own saved layout; the classic one is the layout saved before the simpler one existed. */
export function layoutPrefKey(classic: boolean): string { return classic ? 'layout' : 'layout-simple'; }

/** Where a panel belongs by default (to reopen a closed one there), or null for the fixed ones. */
export function columnOf(id: string, isMaster: boolean, classic = true): { side: 'left' | 'right'; group: string[] } | null {
  const c = defaultColumns(isMaster, classic);
  for (const side of ['left', 'right'] as const) {
    const group = c[side].find((g) => g.includes(id));
    if (group) return { side, group };
  }
  return null;
}

/** A saved layout from before docking (floating boxes), or one without the 3D view: not to be restored. */
export function isLegacyLayout(json: unknown): boolean {
  if (!json || typeof json !== 'object') return true;
  const j = json as { panels?: Record<string, unknown>; floatingGroups?: unknown[] };
  if (!j.panels || !('viewport' in j.panels)) return true;
  return Array.isArray(j.floatingGroups) && j.floatingGroups.length > 0;
}

/** Likewise the toolbars (order, hidden ones): a change or reset in one interface leaves the other's alone. */
export function toolbarPrefKey(classic: boolean): string { return classic ? 'toolbars' : 'toolbars-simple'; }
