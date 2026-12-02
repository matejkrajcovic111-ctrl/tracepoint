// What a key does while an area is being edited (areas/edit.ts). Delete, Backspace and undo never pass to the
// drawing behind (they would delete or undo selected drawing). busy: a corner or the area is being moved; undo and
// redo wait until it is placed or cancelled, so they cannot mix with outlines taken before them. No imports.

export type EditKeyAction = 'cancel' | 'stop' | 'delete' | 'undo' | 'redo' | 'swallow' | null;

export function editKey(e: { key: string; ctrl: boolean; shift: boolean }, s: { busy: boolean; selected: number | null }): EditKeyAction {
  const k = e.key.toLowerCase();
  if (e.key === 'Escape') return s.busy ? 'cancel' : 'stop';
  if (e.key === 'Delete' || e.key === 'Backspace') return s.selected != null ? 'delete' : 'swallow';
  if (e.ctrl && (k === 'z' || k === 'y')) {
    if (s.busy) return 'swallow';
    return k === 'y' || e.shift ? 'redo' : 'undo';
  }
  return null;
}
