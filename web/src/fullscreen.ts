// Full screen (top-bar button, View → Full screen): the browser's tabs and address bar go away, like a desktop app.
// Esc normally leaves full screen, but Esc also cancels drawing; where the browser allows it (Chromium over HTTPS or
// localhost) Esc is kept for the app and leaving takes a held Esc or the button again. F11 (the browser's own full
// screen) always keeps Esc for the app. No imports: tested in Node with a stand-in document.

export interface FullscreenDoc {
  fullscreenElement: unknown;
  documentElement: { requestFullscreen(): Promise<void> };
  exitFullscreen(): Promise<void>;
}
interface KeyboardLockNav { keyboard?: { lock(keys: string[]): Promise<void>; unlock(): void } }

export async function toggleFullscreen(doc: FullscreenDoc, nav: KeyboardLockNav): Promise<void> {
  if (doc.fullscreenElement) {
    nav.keyboard?.unlock();
    await doc.exitFullscreen();
    return;
  }
  await doc.documentElement.requestFullscreen();
  try { await nav.keyboard?.lock(['Escape']); } catch { /* not allowed here: Esc then leaves full screen */ }
}
