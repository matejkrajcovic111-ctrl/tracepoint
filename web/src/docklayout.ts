// The docked panel layout: panels sit in columns beside the 3D view (dockview's grid), tabbed within a group,
// moved, split and resized with dockview's own docking. No imports: tested with node --test.

export interface Columns { left: string[][]; right: string[][] }

/** Default columns, groups top → bottom, tabs within a group. Workers have no Project or Areas panel. */
export function defaultColumns(isMaster: boolean): Columns {
  return {
    left: isMaster ? [['project'], ['layers', 'areas']] : [['layers']],
    right: [['properties'], ['display', 'cad', 'tool']],
  };
}

/** Where a panel belongs by default (to reopen a closed one there), or null for the fixed ones. */
export function columnOf(id: string, isMaster: boolean): { side: 'left' | 'right'; group: string[] } | null {
  const c = defaultColumns(isMaster);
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
