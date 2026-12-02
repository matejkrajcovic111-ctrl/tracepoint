// The other areas' outlines while a work area is drawn, draped on the cloud: each corner at the height of the cloud
// under it. That height does not depend on the view, so a corner found once keeps it; each round picks only a few
// corners still missing (picking is a CPU search), and only those on screen. Until then a corner sits at the area's
// lowest scan height. No imports: tested with node --test.

type P2 = [number, number];
type V3 = [number, number, number];
export interface DrapeArea { id: number; polygon: P2[]; minZ: number | null }

/** A hit farther than this (plan, metres) from the corner is another surface in front of it, not its ground. */
const NEAR = 0.5;

export class DrapeCache {
  private found = new Map<number, { key: string; z: (number | null)[] }>();
  private readonly budget: number;
  constructor(budget = 24) { this.budget = budget; }

  private entry(a: DrapeArea) {
    const key = JSON.stringify(a.polygon);
    let e = this.found.get(a.id);
    if (!e || e.key !== key) { e = { key, z: a.polygon.map(() => null) }; this.found.set(a.id, e); }
    return e;
  }

  /** Each corner's height: picked, or the area's lowest scan height (0 without scans). */
  heights(a: DrapeArea): number[] {
    const e = this.entry(a);
    return e.z.map((z) => z ?? a.minZ ?? 0);
  }

  /** Pick up to `budget` corners still missing that show on screen. */
  update(areas: readonly DrapeArea[], toScreen: (p: V3) => { x: number; y: number } | null, pick: (x: number, y: number) => V3 | null) {
    let left = this.budget;
    for (const a of areas) {
      const e = this.entry(a);
      for (let i = 0; i < a.polygon.length && left > 0; i++) {
        if (e.z[i] != null) continue;
        const [x, y] = a.polygon[i];
        const s = toScreen([x, y, a.minZ ?? 0]);
        if (!s) continue;
        left--;
        const hit = pick(s.x, s.y);
        if (hit && Math.hypot(hit[0] - x, hit[1] - y) <= NEAR) e.z[i] = hit[2];
      }
      if (left <= 0) return;
    }
  }
}
