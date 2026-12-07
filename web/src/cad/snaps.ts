// Object snaps while drawing (3Dsurvey / AutoCAD style): drawn points (PNT), ends and vertices (END), segment
// middles (MID), circle centres (CEN), crossings in plan (INT), the foot of a perpendicular from the last point (PER)
// and the nearest place on a line or circle (NEA). The nearest marker snap within 10 px wins, else NEA within 8 px;
// the caller falls back to the cloud. Import-free (tested with node --test). Coordinates are real values.

export type V3 = [number, number, number];
type Px = { x: number; y: number };
type Project = (p: V3) => Px | null;

export type SnapKind = 'pnt' | 'end' | 'mid' | 'cen' | 'int' | 'per' | 'nea';
export type SnapSet = Record<SnapKind, boolean>;
export const SNAP_KINDS: readonly SnapKind[] = ['pnt', 'end', 'mid', 'cen', 'nea', 'per', 'int'];
export const ALL_SNAPS: SnapSet = { pnt: true, end: true, mid: true, cen: true, int: true, per: true, nea: true };

export interface Snap { kind: SnapKind; p: V3; px: Px }

interface Drawn {
  type: string;
  geometry: { p?: V3; a?: V3; b?: V3; v?: V3[]; closed?: boolean; c?: V3; r?: number };
}

const MARK = 10; // px
const NEA = 8; // px
const CHORDS = 72; // a circle for NEA

const lerp = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const dist = (a: Px, b: Px) => Math.hypot(a.x - b.x, a.y - b.y);

/** Where on screen segment a–b the cursor is nearest: parameter 0…1 and distance in px. */
function onScreenSegment(a: Px, b: Px, c: Px) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.y - a.y) * dy) / len2)) : 0;
  return { t, d: Math.hypot(a.x + dx * t - c.x, a.y + dy * t - c.y) };
}

function segmentsOf(e: Drawn): [V3, V3][] {
  const g = e.geometry;
  if (e.type === 'line' && g.a && g.b) return [[g.a, g.b]];
  if (e.type === 'polyline' && g.v) {
    const out: [V3, V3][] = [];
    for (let i = 1; i < g.v.length; i++) out.push([g.v[i - 1], g.v[i]]);
    if (g.closed && g.v.length > 2) out.push([g.v[g.v.length - 1], g.v[0]]);
    return out;
  }
  return [];
}

function circleChords(c: V3, r: number): [V3, V3][] {
  const pts: V3[] = [];
  for (let i = 0; i <= CHORDS; i++) {
    const a = (i / CHORDS) * Math.PI * 2;
    pts.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), c[2]]);
  }
  return pts.slice(1).map((p, i) => [pts[i], p]);
}

/**
 * The visible part of segment a–b: when one end is behind the camera (project gives null), that end moves along the
 * segment to just in front of it (bisection on the projector), so a line running past the camera still snaps.
 */
function visiblePart(a: V3, b: V3, project: Project): [V3, V3] | null {
  const pa = project(a), pb = project(b);
  if (pa && pb) return [a, b];
  if (!pa && !pb) return null;
  const [hid, vis] = pa ? [b, a] : [a, b];
  let lo = 0, hi = 1; // parameter from the hidden end (0) to the visible one (1); hi stays visible
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (project(lerp(hid, vis, m))) hi = m; else lo = m; }
  // A little further in, so the moved end is not on the edge of the view volume.
  const cut = lerp(hid, vis, hi + (1 - hi) * 1e-3);
  return pa ? [a, cut] : [cut, b];
}

/**
 * The 3D parameter of the point on a–b that shows at screen parameter `s` (0 at a, 1 at b on screen). Under
 * perspective the screen parameter is not the 3D one: projecting the 3D middle gives the projective factor.
 */
function screenToSegment(a: V3, b: V3, pa: Px, pb: Px, s: number, project: Project): number {
  const m = project(lerp(a, b, 0.5));
  const dx = pb.x - pa.x, dy = pb.y - pa.y;
  const len2 = dx * dx + dy * dy;
  if (!m || !len2) return s;
  const sm = ((m.x - pa.x) * dx + (m.y - pa.y) * dy) / len2;
  if (!(sm > 0 && sm < 1)) return s;
  const c = 1 / sm - 1; // screen s(t) = t / (t + c (1 − t)); c = 1 without perspective
  return (s * c) / (1 - s + s * c);
}

/** Crossing of two segments in plan: their parameters, or null. */
function crossing(a: [V3, V3], b: [V3, V3]): { t: number; u: number } | null {
  const [p, p2] = a, [q, q2] = b;
  const rx = p2[0] - p[0], ry = p2[1] - p[1], sx = q2[0] - q[0], sy = q2[1] - q[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const qpx = q[0] - p[0], qpy = q[1] - p[1];
  const t = (qpx * sy - qpy * sx) / den;
  const u = (qpx * ry - qpy * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { t, u } : null;
}

/** Foot of the perpendicular from `from` onto segment a–b in plan (height along the segment), or null off it. */
function foot(from: V3, a: V3, b: V3): V3 | null {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (!len2) return null;
  const t = ((from[0] - a[0]) * dx + (from[1] - a[1]) * dy) / len2;
  return t >= 0 && t <= 1 ? lerp(a, b, t) : null;
}

export function findSnap(entities: Iterable<Drawn>, project: Project, cursor: Px, on: SnapSet,
  opts: { from?: V3 | null; extra?: readonly V3[] } = {}): Snap | null {
  let best: Snap | null = null;
  let bestD = MARK + 0.001;
  const mark = (kind: SnapKind, p: V3) => {
    if (!on[kind]) return;
    const s = project(p);
    if (!s) return;
    const d = dist(s, cursor);
    if (d < bestD) { bestD = d; best = { kind, p, px: s }; }
  };

  // Segments near the cursor (for NEA, PER, INT): the ones within the marker distance on screen.
  const nearSegs: [V3, V3][] = [];
  let nea: Snap | null = null;
  let neaD = NEA + 0.001;
  const segNear = (s: [V3, V3]) => {
    const v = visiblePart(s[0], s[1], project);
    if (!v) return;
    const a = project(v[0])!, b = project(v[1])!;
    const o = onScreenSegment(a, b, cursor);
    if (o.d > MARK) return;
    nearSegs.push(s);
    if (on.nea && o.d < neaD) {
      const p = lerp(v[0], v[1], screenToSegment(v[0], v[1], a, b, o.t, project));
      const px = project(p);
      if (px) { neaD = o.d; nea = { kind: 'nea', p, px }; }
    }
  };

  for (const e of entities) {
    const g = e.geometry;
    if (e.type === 'point' && g.p) mark('pnt', g.p);
    if (e.type === 'circle' && g.c && g.r) {
      mark('cen', g.c);
      for (const s of circleChords(g.c, g.r)) {
        const a = project(s[0]), b = project(s[1]);
        if (!a || !b) continue;
        const o = onScreenSegment(a, b, cursor);
        if (on.nea && o.d < neaD) { const p = lerp(s[0], s[1], screenToSegment(s[0], s[1], a, b, o.t, project)); const px = project(p); if (px) { neaD = o.d; nea = { kind: 'nea', p, px }; } }
      }
    }
    if (e.type === 'line' && g.a && g.b) { mark('end', g.a); mark('end', g.b); }
    if (e.type === 'polyline' && g.v) for (const p of g.v) mark('end', p);
    for (const s of segmentsOf(e)) {
      mark('mid', lerp(s[0], s[1], 0.5));
      segNear(s);
    }
  }
  for (const p of opts.extra ?? []) mark('end', p);
  for (let i = 1; i < (opts.extra?.length ?? 0); i++) segNear([opts.extra![i - 1], opts.extra![i]]);

  if (on.per && opts.from) for (const s of nearSegs) { const f = foot(opts.from, s[0], s[1]); if (f) mark('per', f); }
  if (on.int) {
    for (let i = 0; i < nearSegs.length; i++) {
      for (let j = i + 1; j < nearSegs.length; j++) {
        const c = crossing(nearSegs[i], nearSegs[j]);
        if (!c) continue;
        const za = lerp(nearSegs[i][0], nearSegs[i][1], c.t);
        const zb = lerp(nearSegs[j][0], nearSegs[j][1], c.u);
        // Segments that only touch at a shared vertex are END, not a crossing.
        if ((c.t === 0 || c.t === 1) && (c.u === 0 || c.u === 1)) continue;
        mark('int', [za[0], za[1], (za[2] + zb[2]) / 2]);
      }
    }
  }
  return best ?? nea;
}
