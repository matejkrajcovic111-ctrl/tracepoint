// Point picking on the CPU: which loaded cloud point is under the cursor.
// Used for the cursor readout, the orbit pivot, zoom-to-cursor and the Point snap and Q-Lock.
// potree-core's GPU picker misses hits with current three.js (render-target scissor), so we project the points of
// the octree nodes on the cursor ray ourselves. Pure maths here; pointview.ts collects the sources.

export interface PickSource {
  id: number;
  /** xyz triples in the node's local space. */
  positions: ArrayLike<number>;
  /** Column-major 4x4: node local → clip space (projection · view · node world). */
  matrix: ArrayLike<number>;
  /** Optional column-major 4x4: node local → clipping-box unit space; points outside the unit cube are hidden. */
  clip?: ArrayLike<number>;
  /** Optional: is point i hidden (a pending deletion or outside the work area)? */
  hidden?: (i: number) => boolean;
  /** Optional: the class of each point and the hidden classes as a bit mask (bit n = class n), as the shader hides them. */
  classes?: ArrayLike<number>;
  classHide?: number;
}

export interface PickHit { source: PickSource; index: number; w: number }

/** Points this much farther (relative depth) than the nearest one still count as "on top" (2 %: 1 m at 50 m). */
export const DEPTH_BAND = 0.02;

/**
 * The point within `tol` (NDC units, per axis) of `cursor` (NDC) that shows under the cross: among the points on top
 * (depth within DEPTH_BAND of the nearest one) the one nearest the cursor on screen; null if none. Hidden points
 * (clip box, pending deletions, hidden classes) never count.
 */
export function pickNearest(sources: PickSource[], cursor: [number, number], tol: [number, number]): PickHit | null {
  const found: { source: PickSource; index: number; w: number; d2: number }[] = [];
  let minW = Infinity;
  const [cx, cy] = cursor, [tx, ty] = tol;
  for (const s of sources) {
    const m = s.matrix, p = s.positions, n = p.length;
    const m0 = m[0], m1 = m[1], m3 = m[3], m4 = m[4], m5 = m[5], m7 = m[7];
    const m8 = m[8], m9 = m[9], m11 = m[11], m12 = m[12], m13 = m[13], m15 = m[15];
    const c = s.clip, cls = s.classes, hide = s.classHide ?? 0;
    for (let i = 0; i < n; i += 3) {
      const x = p[i], y = p[i + 1], z = p[i + 2];
      const w = m3 * x + m7 * y + m11 * z + m15;
      if (w <= 1e-9 || w > minW * (1 + DEPTH_BAND)) continue;
      const dx = (m0 * x + m4 * y + m8 * z + m12) / w - cx;
      if (dx > tx || dx < -tx) continue;
      const dy = (m1 * x + m5 * y + m9 * z + m13) / w - cy;
      if (dy > ty || dy < -ty) continue;
      if (hide && cls && (hide >> (cls[i / 3] & 31)) & 1) continue;
      if (c && !insideUnitBox(c, x, y, z)) continue;
      if (s.hidden?.(i / 3)) continue;
      if (w < minW) minW = w;
      found.push({ source: s, index: i / 3, w, d2: (dx / tx) ** 2 + (dy / ty) ** 2 });
    }
  }
  let best: (typeof found)[number] | null = null;
  for (const f of found) if (f.w <= minW * (1 + DEPTH_BAND) && (!best || f.d2 < best.d2)) best = f;
  return best && { source: best.source, index: best.index, w: best.w };
}

/** Is the point (node local) inside the clip box, given node local → box unit space (cube −0.5…0.5)? */
function insideUnitBox(c: ArrayLike<number>, x: number, y: number, z: number): boolean {
  const bx = c[0] * x + c[4] * y + c[8] * z + c[12];
  if (bx < -0.5 || bx > 0.5) return false;
  const by = c[1] * x + c[5] * y + c[9] * z + c[13];
  if (by < -0.5 || by > 0.5) return false;
  const bz = c[2] * x + c[6] * y + c[10] * z + c[14];
  return bz >= -0.5 && bz <= 0.5;
}

