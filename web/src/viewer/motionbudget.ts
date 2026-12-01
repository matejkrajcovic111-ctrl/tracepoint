// Detail while moving. On an office PC a dense view took 50-100 ms a frame, so turning or orbiting stuttered. While
// the view moves and frames are slower than TARGET_MS, the share of the point budget drawn drops step by step (to
// MIN_SCALE at most), and climbs back when frames are quick; RESTORE_AFTER_MS after the view stops everything is
// back (the points are still loaded, so that is instant). A fast computer stays at full detail throughout.

/** A frame this quick feels smooth enough while moving (about 30 frames a second). */
export const TARGET_MS = 33;
/** Never fewer than this share of the points. */
export const MIN_SCALE = 0.15;
/** Full detail this long after the last moving frame (mouse events do not come every frame). */
export const RESTORE_AFTER_MS = 150;

export class MotionBudget {
  private scale = 1;
  private lastMove = -Infinity;

  /** After a drawn frame: whether the view moved, what the frame cost (ms). Returns the share of points to draw. */
  next(now: number, moving: boolean, costMs: number): number {
    if (!moving) {
      if (now - this.lastMove > RESTORE_AFTER_MS) this.scale = 1;
      return this.scale;
    }
    this.lastMove = now;
    if (costMs > TARGET_MS) this.scale = Math.max(MIN_SCALE, this.scale * Math.max(0.5, Math.min(0.9, TARGET_MS / costMs)));
    else if (costMs < TARGET_MS * 0.6) this.scale = Math.min(1, this.scale * 1.15);
    return this.scale;
  }
}
