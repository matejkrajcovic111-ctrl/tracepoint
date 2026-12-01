// Drawing tools as a pure state machine: clicks in, finished objects out. No three.js or DOM here, so it is
// tested with node --test. Coordinates are real (national grid) values.

export type V3 = [number, number, number];
/** vertexpoints: click lines/polylines to put points on their vertices (the controller handles its clicks).
 *  area: the corners of a work area (master); it ends as a closed polyline the controller turns into an area. */
export type ToolName = 'point' | 'line' | 'polyline' | 'circle' | 'vertexpoints' | 'area';

export type Commit =
  | { type: 'point'; geometry: { p: V3 } }
  | { type: 'line'; geometry: { a: V3; b: V3 } }
  | { type: 'polyline'; geometry: { v: V3[]; closed: boolean } }
  | { type: 'circle'; geometry: { c: V3; r: number } };

/** `cut`: the lines show what a command takes away (drawn thick and red). */
export interface Preview { lines: [V3, V3][]; circle?: { c: V3; r: number }; cut?: boolean }

const same = (a: V3, b: V3) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const flat = (a: V3, b: V3) => Math.hypot(b[0] - a[0], b[1] - a[1]);

export class DrawTool {
  readonly name: ToolName;
  private pts: V3[] = [];

  constructor(name: ToolName) { this.name = name; }

  /** Points clicked so far for the object in progress. */
  get pending(): readonly V3[] { return this.pts; }

  click(p: V3): Commit[] {
    switch (this.name) {
      case 'point':
        return [{ type: 'point', geometry: { p } }];
      case 'line': {
        const a = this.pts[0];
        if (!a) { this.pts = [p]; return []; }
        if (same(a, p)) return [];
        this.pts = [p];
        return [{ type: 'line', geometry: { a, b: p } }];
      }
      case 'polyline':
      case 'area': {
        const last = this.pts[this.pts.length - 1];
        if (!last || !same(last, p)) this.pts.push(p);
        return [];
      }
      case 'circle': {
        const c = this.pts[0];
        if (!c) { this.pts = [p]; return []; }
        const r = flat(c, p);
        if (r === 0) return [];
        this.pts = [];
        return [{ type: 'circle', geometry: { c, r } }];
      }
      case 'vertexpoints':
        return [];
    }
  }

  backspace() { this.pts.pop(); }

  /** Enter / right click: end the object in progress. */
  finish(): Commit[] {
    const pts = this.pts;
    if (this.name === 'area') {
      if (pts.length < 3) return [];
      this.pts = [];
      return [{ type: 'polyline', geometry: { v: pts, closed: true } }];
    }
    this.pts = [];
    return this.name === 'polyline' && pts.length >= 2 ? [{ type: 'polyline', geometry: { v: pts, closed: false } }] : [];
  }

  /** Close a polyline (command option C). */
  close(): Commit[] {
    if (this.name !== 'polyline' || this.pts.length < 3) return this.finish();
    const v = this.pts;
    this.pts = [];
    return [{ type: 'polyline', geometry: { v, closed: true } }];
  }

  /** Esc: drop the object in progress, or leave the tool when nothing is pending. */
  cancel(): 'cancelled' | 'exit' {
    if (this.pts.length) { this.pts = []; return 'cancelled'; }
    return 'exit';
  }

  preview(cursor: V3 | null): Preview {
    const lines: [V3, V3][] = [];
    if (this.name === 'circle') {
      const c = this.pts[0];
      return c && cursor ? { lines: [[c, cursor]], circle: { c, r: flat(c, cursor) } } : { lines };
    }
    for (let i = 1; i < this.pts.length; i++) lines.push([this.pts[i - 1], this.pts[i]]);
    const last = this.pts[this.pts.length - 1];
    if (last && cursor && this.name !== 'point') lines.push([last, cursor]);
    // An area always closes: the edge back to the first corner.
    if (this.name === 'area' && cursor && this.pts.length >= 2) lines.push([cursor, this.pts[0]]);
    return { lines };
  }

  prompt(): string {
    if (this.name === 'point') return 'cad.prompt.point';
    if (this.name === 'vertexpoints') return 'cad.prompt.pickLinework';
    if (this.name === 'circle') return this.pts.length ? 'cad.prompt.radius' : 'cad.prompt.center';
    if (this.name === 'area') return this.pts.length ? 'cad.prompt.areaNext' : 'cad.prompt.areaFirst';
    return this.pts.length ? 'cad.prompt.next' : 'cad.prompt.first';
  }
}

/** The candidate vertex nearest to the cursor on screen, if within tolPx. */
export function snapToVertices(cursorPx: { x: number; y: number }, candidates: { p: V3; px: { x: number; y: number } }[], tolPx = 8): V3 | null {
  let best: V3 | null = null;
  let bestD = tolPx;
  for (const c of candidates) {
    const d = Math.hypot(c.px.x - cursorPx.x, c.px.y - cursorPx.y);
    if (d <= bestD) { bestD = d; best = c.p; }
  }
  return best;
}
