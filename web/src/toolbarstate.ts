// The task toolbars above the 3D view (like QGIS): their order and which are switched off, saved in the user's
// settings as `toolbars`. Import-free (tested with node --test).

export interface ToolbarState { order: string[]; hidden: string[] }

/** A saved state made valid for the toolbars there are now: each once, new ones at the end, unknown ones dropped. */
export function normalizeToolbars(raw: unknown, ids: readonly string[]): ToolbarState {
  const known = new Set(ids);
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && known.has(x)))] : []);
  const order = list(r.order);
  for (const id of ids) if (!order.includes(id)) order.push(id);
  return { order, hidden: list(r.hidden) };
}

/** The toolbar `id` moved before `before` (null: to the end). */
export function moveToolbar(s: ToolbarState, id: string, before: string | null): ToolbarState {
  if (id === before || !s.order.includes(id)) return s;
  const order = s.order.filter((x) => x !== id);
  const at = before === null ? -1 : order.indexOf(before);
  order.splice(at < 0 ? order.length : at, 0, id);
  return { ...s, order };
}

/** Switch a toolbar off, or on again. */
export function toggleToolbar(s: ToolbarState, id: string): ToolbarState {
  return { ...s, hidden: s.hidden.includes(id) ? s.hidden.filter((x) => x !== id) : [...s.hidden, id] };
}
