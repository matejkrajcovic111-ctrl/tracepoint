// Run a function at most once per frame, however often it is asked for (a burst of changes, one redraw). No imports.

/** A trigger: the first call in a frame schedules `fn` for the next frame; further calls before then do nothing. */
export function oncePerFrame(fn: () => void, schedule: (cb: () => void) => unknown = (cb) => requestAnimationFrame(cb)): () => void {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    schedule(() => { queued = false; fn(); });
  };
}
