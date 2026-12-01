// Full screen: the top-bar button and View → Full screen hide the browser's tabs and address bar, like a desktop app.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toggleFullscreen, type FullscreenDoc } from '../src/fullscreen.ts';

function fakeDoc(opts: { full?: boolean; keyboard?: boolean } = {}) {
  const calls: string[] = [];
  const doc: FullscreenDoc = {
    fullscreenElement: opts.full ? {} : null,
    documentElement: { requestFullscreen: async () => { calls.push('request'); } },
    exitFullscreen: async () => { calls.push('exit'); },
  };
  const nav = opts.keyboard
    ? { keyboard: { lock: async (keys: string[]) => { calls.push(`lock ${keys.join(',')}`); }, unlock: () => { calls.push('unlock'); } } }
    : {};
  return { doc, nav, calls };
}

describe('toggleFullscreen', () => {
  it('goes full screen when not, and keeps Esc for the app where the browser allows it (Esc cancels drawing)', async () => {
    const { doc, nav, calls } = fakeDoc({ keyboard: true });
    await toggleFullscreen(doc, nav);
    assert.deepEqual(calls, ['request', 'lock Escape']);
  });

  it('still goes full screen without keyboard lock (plain http, Firefox)', async () => {
    const { doc, nav, calls } = fakeDoc();
    await toggleFullscreen(doc, nav);
    assert.deepEqual(calls, ['request']);
  });

  it('leaves full screen when in it', async () => {
    const { doc, nav, calls } = fakeDoc({ full: true, keyboard: true });
    await toggleFullscreen(doc, nav);
    assert.deepEqual(calls, ['unlock', 'exit']);
  });

  it('a refused keyboard lock does not undo full screen', async () => {
    const { doc, calls } = fakeDoc();
    await toggleFullscreen(doc, { keyboard: { lock: async () => { throw new Error('not allowed'); }, unlock: () => {} } });
    assert.deepEqual(calls, ['request']);
  });
});

describe('web app manifest', () => {
  it('opens tracepoint in its own window, without tabs and address bar', () => {
    const m = JSON.parse(readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'));
    assert.equal(m.name, 'tracepoint');
    assert.equal(m.start_url, '/');
    assert.equal(m.display, 'standalone');
    assert.ok(m.icons.some((i: { src: string }) => i.src === '/favicon.svg'));
  });

  it('is linked from both pages', () => {
    for (const page of ['index.html', 'login.html']) {
      assert.match(readFileSync(new URL(`../${page}`, import.meta.url), 'utf8'), /<link rel="manifest" href="\/manifest\.webmanifest">/);
    }
  });
});
