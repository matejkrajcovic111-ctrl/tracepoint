// When the 3D view needs drawing. A full frame of a dense cloud (every visible octree node, the edge shading, the
// photos, the drawing) cost an office PC 70-100 ms, and the view used to draw it 60 times a second even when nothing
// changed. Now a frame is drawn only when the camera moved, something is still loading or moving, or someone said
// the picture changed (invalidate); and at least every IDLE_REDRAW_MS anyway, so a change nobody reported shows late
// instead of never.

/** Keep drawing this long after a change: what the move uncovered starts loading on the frames that follow. */
export const SETTLE_MS = 300;
/** Draw at least this often, even when nothing seems to change. */
export const IDLE_REDRAW_MS = 1000;
/**
 * While points only load (nothing moves), a frame waits LOADING_COST_FACTOR times as long as the last one took, at
 * most this long: an office PC drawing a dense spot in 100 ms gives the time between to the loading (which runs on
 * the same thread), a fast one still draws every frame.
 */
export const LOADING_MAX_GAP_MS = 300;
const LOADING_COST_FACTOR = 3;

export class RedrawGate {
  private last: number[] = [];
  private lastDraw = -Infinity;
  private until = -Infinity;
  private dirty = true;
  private cost = 0;
  private wasLoading = false;
  /** Whether the camera's picture changed at the last shouldDraw. */
  cameraMoved = false;

  /** How long the last frame took to draw (ms). */
  drawCost(ms: number) { this.cost = ms; }

  /** The picture changed: draw the next frame, and keep drawing for ms after now. */
  invalidate(now: number, ms = 0) {
    this.dirty = true;
    this.until = Math.max(this.until, now + ms);
  }

  /**
   * Whether to draw this frame. view: the numbers that fix what the camera sees (its matrices, the canvas size);
   * moving: something moves on screen (a glide, a fade); loading: points are still arriving.
   */
  shouldDraw(now: number, view: ArrayLike<number>, moving: boolean, loading = false): boolean {
    const changed = !sameNumbers(view, this.last);
    this.cameraMoved = changed;
    if (changed || moving) this.until = Math.max(this.until, now + SETTLE_MS);
    const since = now - this.lastDraw;
    // The frame after loading ended shows the last points.
    const loaded = this.wasLoading && !loading;
    this.wasLoading = loading;
    const draw = this.dirty || changed || moving || loaded || now <= this.until || since >= IDLE_REDRAW_MS
      || (loading && since >= Math.min(LOADING_MAX_GAP_MS, this.cost * LOADING_COST_FACTOR));
    if (draw) {
      this.dirty = false;
      this.lastDraw = now;
      if (changed) this.last = Array.from(view);
    }
    return draw;
  }
}

function sameNumbers(a: ArrayLike<number>, b: ArrayLike<number>) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
