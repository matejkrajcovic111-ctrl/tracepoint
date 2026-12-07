// Keys while editing an area: they never reach the drawing (Delete must not delete selected drawing), and undo or
// redo waits until a corner move or area move in progress is finished or cancelled.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { editKey } from '../src/areas/editkeys.ts';

const k = (key: string, mods: Partial<{ ctrl: boolean; shift: boolean }> = {}) => ({ key, ctrl: !!mods.ctrl, shift: !!mods.shift });
const idle = { busy: false, selected: null as number | null, canUndo: true, canRedo: true };

describe('keys while editing an area', () => {
  it('Delete on a grabbed (just clicked) corner deletes that corner, never passes to the drawing', () => {
    assert.equal(editKey(k('Delete'), { ...idle, busy: true, selected: 2 }), 'delete');
    assert.equal(editKey(k('Backspace'), { ...idle, busy: true, selected: 2 }), 'delete');
    assert.equal(editKey(k('Delete'), idle), 'swallow');
  });
  it('undo and redo wait while a move is in progress', () => {
    assert.equal(editKey(k('z', { ctrl: true }), { ...idle, busy: true }), 'swallow');
    assert.equal(editKey(k('y', { ctrl: true }), { ...idle, busy: true }), 'swallow');
    assert.equal(editKey(k('z', { ctrl: true }), idle), 'undo');
    assert.equal(editKey(k('Z', { ctrl: true, shift: true }), idle), 'redo');
  });
  it('with nothing to undo or redo in the edit, Ctrl+Z / Ctrl+Y go to the drawing undo', () => {
    assert.equal(editKey(k('z', { ctrl: true }), { ...idle, canUndo: false }), null);
    assert.equal(editKey(k('y', { ctrl: true }), { ...idle, canRedo: false }), null);
    assert.equal(editKey(k('Z', { ctrl: true, shift: true }), { ...idle, canRedo: false }), null);
    assert.equal(editKey(k('z', { ctrl: true }), { ...idle, canRedo: false }), 'undo');
  });
  it('a held Ctrl+Z (key repeat) never spills over into the drawing undo', () => {
    assert.equal(editKey({ ...k('z', { ctrl: true }), repeat: true }, { ...idle, canUndo: false }), 'swallow');
    assert.equal(editKey({ ...k('z', { ctrl: true }), repeat: true }, idle), 'undo');
  });
  it('Esc cancels a move in progress, else ends editing; other keys pass', () => {
    assert.equal(editKey(k('Escape'), { ...idle, busy: true }), 'cancel');
    assert.equal(editKey(k('Escape'), idle), 'stop');
    assert.equal(editKey(k('a'), idle), null);
  });
});
