// Labels that would cover each other: given their boxes on screen in priority order (nearest first), which to show.
// A grid of cells keeps it fast for hundreds of labels. No imports (tested with node --test).

export interface Box { x0: number; y0: number; x1: number; y1: number }

const CELL = 64;

export function declutter(boxes: readonly (Box | null)[]): boolean[] {
  const cells = new Map<number, Box[]>();
  const key = (cx: number, cy: number) => cx * 73856093 ^ cy * 19349663;
  return boxes.map((b) => {
    if (!b) return false;
    const cx0 = Math.floor(b.x0 / CELL), cx1 = Math.floor(b.x1 / CELL), cy0 = Math.floor(b.y0 / CELL), cy1 = Math.floor(b.y1 / CELL);
    for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) {
      for (const o of cells.get(key(cx, cy)) ?? []) {
        if (b.x0 < o.x1 && o.x0 < b.x1 && b.y0 < o.y1 && o.y0 < b.y1) return false;
      }
    }
    for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) {
      const k = key(cx, cy);
      const list = cells.get(k);
      if (list) list.push(b); else cells.set(k, [b]);
    }
    return true;
  });
}

/** The order labels claim their place in: forced ones first (in their order), then nearest to the camera first. */
export function byPriority(items: readonly { forced: boolean; d: number }[]): number[] {
  return items.map((_, i) => i).sort((a, b) => {
    const fa = items[a].forced, fb = items[b].forced;
    if (fa !== fb) return fa ? -1 : 1;
    return fa ? a - b : items[a].d - items[b].d || a - b;
  });
}
