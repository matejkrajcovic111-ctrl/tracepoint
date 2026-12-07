// Drawing tools as a pure state machine: clicks in, finished objects out. No three.js or DOM here, so it is
// tested with node --test. Coordinates are real (national grid) values.

export type V3 = [number, number, number];
/**
 * vertexpoints: click lines/polylines to put points on their vertices; intersection: click two lines, a point where
 * they cross (the controller handles both tools' clicks). There is no Line tool: Polyline draws lines.
 */
export const TOOL_NAMES = ['point', 'polyline', 'circle', 'vertexpoints', 'intersection'] as const;
export type ToolName = typeof TOOL_NAMES[number];

/** The code (Tool settings) a new point gets: only single points (Point, Intersection), never vertex points. */
export function codeFor(tool: ToolName, code: string): string | undefined {
  return code && (tool === 'point' || tool === 'intersection') ? code : undefined;
}

export type Commit =
  | { type: 'point'; geometry: { p: V3 } }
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

  /** Intersection: the first line's segment once picked (shown until the second is picked or Esc). */
  get first(): [V3, V3] | null { return this.name === 'intersection' && this.pts.length === 2 ? [this.pts[0], this.pts[1]] : null; }
  setFirst(seg: [V3, V3] | null) { this.pts = seg ? [seg[0], seg[1]] : []; }

  click(p: V3): Commit[] {
    switch (this.name) {
      case 'point':
        return [{ type: 'point', geometry: { p } }];
      case 'polyline': {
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
      case 'intersection':
        return [];
    }
  }

  backspace() { this.pts.pop(); }

  /** Enter / right click: end the object in progress. */
  finish(): Commit[] {
    const pts = this.pts;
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
    if (last && cursor && this.name !== 'point' && this.name !== 'intersection') lines.push([last, cursor]);
    return { lines };
  }

  prompt(): string {
    if (this.name === 'point') return 'cad.prompt.point';
    if (this.name === 'vertexpoints') return 'cad.prompt.pickLinework';
    if (this.name === 'intersection') return this.pts.length ? 'cad.intersectSecond' : 'cad.intersectFirst';
    if (this.name === 'circle') return this.pts.length ? 'cad.prompt.radius' : 'cad.prompt.center';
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
