// What a key does while an area is being edited (areas/edit.ts). Delete and Backspace never pass to the drawing
// behind (they would delete selected drawing). busy: a corner or the area is being moved; undo and redo wait until it
// is placed or cancelled, so they cannot mix with outlines taken before them. With nothing to undo (redo) in the
// edit, Ctrl+Z (Ctrl+Y) passes on to the drawing's own undo. No imports.

export type EditKeyAction = 'cancel' | 'stop' | 'delete' | 'undo' | 'redo' | 'swallow' | null;

export function editKey(e: { key: string; ctrl: boolean; shift: boolean; repeat?: boolean }, s: { busy: boolean; selected: number | null; canUndo: boolean; canRedo: boolean }): EditKeyAction {
  const k = e.key.toLowerCase();
  if (e.key === 'Escape') return s.busy ? 'cancel' : 'stop';
  if (e.key === 'Delete' || e.key === 'Backspace') return s.selected != null ? 'delete' : 'swallow';
  if (e.ctrl && (k === 'z' || k === 'y')) {
    if (s.busy) return 'swallow';
    const redo = k === 'y' || e.shift;
    // Only a fresh press passes on: a held key must not run on into undoing drawing.
    if (redo ? !s.canRedo : !s.canUndo) return e.repeat ? 'swallow' : null;
    return redo ? 'redo' : 'undo';
  }
  return null;
}
