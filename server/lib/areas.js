// Geometry of work areas: polygons in plan, real (national-grid) coordinates as float64.
// Pure functions: valid polygons, overlap between areas, which objects and scans touch an area.

const TOL = 0.001; // 1 mm: closer than this to a border counts as on it

const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function distToSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

const edges = (poly) => poly.map((a, i) => [a, poly[(i + 1) % poly.length]]);

/** Do segments ab and cd meet (touching counts)? */
function segmentsMeet(a, b, c, d) {
  const d1 = orient(c, d, a), d2 = orient(c, d, b), d3 = orient(a, b, c), d4 = orient(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return distToSegment(a, c, d) <= 1e-9 || distToSegment(b, c, d) <= 1e-9 || distToSegment(c, a, b) <= 1e-9 || distToSegment(d, a, b) <= 1e-9;
}

/** Do segments ab and cd cross properly: each passes through the other, with every end more than tol off the other line? */
function segmentsCross(a, b, c, d, tol = TOL) {
  const d1 = orient(c, d, a), d2 = orient(c, d, b), d3 = orient(a, b, c), d4 = orient(a, b, d);
  if (!(d1 * d2 < 0 && d3 * d4 < 0)) return false;
  const lcd = Math.hypot(d[0] - c[0], d[1] - c[1]), lab = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return Math.min(Math.abs(d1), Math.abs(d2)) / lcd > tol && Math.min(Math.abs(d3), Math.abs(d4)) / lab > tol;
}

const signedArea = (poly) => poly.reduce((s, a, i) => { const b = poly[(i + 1) % poly.length]; return s + (a[0] - poly[0][0]) * (b[1] - poly[0][1]) - (b[0] - poly[0][0]) * (a[1] - poly[0][1]); }, 0) / 2;

const boundaryDist = (poly, p) => Math.min(...edges(poly).map(([a, b]) => distToSegment(p, a, b)));

/** Is (x, y) inside the polygon or on its border? */
export function insidePolygon(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside || boundaryDist(poly, [x, y]) <= 1e-6;
}

/** A fast inside-or-on-the-border test for many points (a work area's point export). */
export function insideTester(poly) {
  const { min, max } = polygonBox(poly);
  const es = edges(poly);
  return (x, y) => {
    if (x < min[0] - 1e-6 || x > max[0] + 1e-6 || y < min[1] - 1e-6 || y > max[1] + 1e-6) return false;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    if (inside) return true;
    for (const [a, b] of es) if (distToSegment([x, y], a, b) <= 1e-6) return true;
    return false;
  };
}

/** A clean polygon [[x, y], …] (at least 3 corners, at most maxCorners, no crossing edges, some area); throws a
 *  readable error. */
export function validatePolygon(input, { maxCorners = Infinity } = {}) {
  if (!Array.isArray(input) || input.length > 10000) throw new Error('An area needs a list of corners.');
  const pts = [];
  for (const p of input) {
    if (!Array.isArray(p) || p.length < 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || Math.abs(p[0]) > 1e8 || Math.abs(p[1]) > 1e8) {
      throw new Error('Area corners need x and y coordinates.');
    }
    const q = [p[0], p[1]];
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) > 1e-6) pts.push(q);
  }
  if (pts.length > 1 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) <= 1e-6) pts.pop();
  if (pts.length < 3) throw new Error('An area needs at least 3 corners.');
  if (pts.length > maxCorners) throw new Error(`An area can have at most ${maxCorners} corners.`);
  const es = edges(pts);
  for (let i = 0; i < es.length; i++) {
    for (let j = i + 1; j < es.length; j++) {
      if (j === i + 1 || (i === 0 && j === es.length - 1)) continue; // neighbouring edges share a corner
      if (segmentsMeet(es[i][0], es[i][1], es[j][0], es[j][1])) throw new Error('The edges of an area must not cross.');
    }
  }
  if (Math.abs(signedArea(pts)) < 1e-4) throw new Error('The area has no area.');
  return pts;
}

/** Points just inside a polygon: every corner and every edge midpoint, moved 1 cm inward. */
function innerSamples(poly) {
  const s = Math.sign(signedArea(poly)) || 1; // counter-clockwise: inside is to the left
  const out = [];
  for (const [a, b] of edges(poly)) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!len) continue;
    const nx = (-(b[1] - a[1]) / len) * s, ny = ((b[0] - a[0]) / len) * s;
    const step = Math.min(0.01, len / 4);
    out.push([(a[0] + b[0]) / 2 + nx * step, (a[1] + b[1]) / 2 + ny * step]);
  }
  return out;
}

/** Do two areas overlap (more than a shared border)? */
export function polygonsOverlap(A, B) {
  for (const [a, b] of edges(A)) for (const [c, d] of edges(B)) if (segmentsCross(a, b, c, d)) return true;
  const deepInside = (P, q) => insidePolygon(P, q[0], q[1]) && boundaryDist(P, q) > TOL;
  for (const q of [...A, ...innerSamples(A)]) if (deepInside(B, q)) return true;
  for (const q of [...B, ...innerSamples(B)]) if (deepInside(A, q)) return true;
  return false;
}

/** Plan bounding box of a polygon. */
export function polygonBox(poly) {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  return { min: [Math.min(...xs), Math.min(...ys)], max: [Math.max(...xs), Math.max(...ys)] };
}

/** Does a scan's extent (min/max, real coordinates) touch the area's box? */
export function extentTouches(poly, min, max) {
  const b = polygonBox(poly);
  return min[0] <= b.max[0] && max[0] >= b.min[0] && min[1] <= b.max[1] && max[1] >= b.min[1];
}

/** Does a drawn object touch the area: a vertex inside it, or a segment (or a circle) crossing its border? */
export function entityTouches(poly, e) {
  const g = e.geometry || {};
  if (e.type === 'point') return !!g.p && insidePolygon(poly, g.p[0], g.p[1]);
  if (e.type === 'circle') {
    if (!g.c || !(g.r >= 0)) return false;
    if (insidePolygon(poly, g.c[0], g.c[1])) return true;
    // The border meets the circle when some edge comes within r and not every corner is inside it.
    const near = edges(poly).some(([a, b]) => distToSegment(g.c, a, b) <= g.r);
    return near && poly.some((p) => Math.hypot(p[0] - g.c[0], p[1] - g.c[1]) >= g.r);
  }
  const v = e.type === 'line' ? [g.a, g.b] : g.v;
  if (!Array.isArray(v) || v.some((p) => !Array.isArray(p))) return false;
  if (v.some((p) => insidePolygon(poly, p[0], p[1]))) return true;
  const segs = v.slice(1).map((p, i) => [v[i], p]);
  if (e.type === 'polyline' && g.closed && v.length > 2) segs.push([v[v.length - 1], v[0]]);
  return segs.some(([a, b]) => edges(poly).some(([c, d]) => segmentsMeet(a, b, c, d)));
}

/** Is (x, y) inside the polygon, or within tol of its border? */
const insideNear = (poly, p, tol = TOL) => insidePolygon(poly, p[0], p[1]) || boundaryDist(poly, p) <= tol;

/**
 * Does segment ab stay inside the polygon (its border counts)? The segment is cut where it meets the polygon's
 * edges and corners; each piece's middle must be inside, so a segment leaving through a notch and coming back is
 * caught even when both ends are inside.
 */
function segmentInside(poly, a, b) {
  if (!insideNear(poly, a) || !insideNear(poly, b)) return false;
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  if (!l2) return true;
  const ts = [0, 1];
  for (const [c, d] of edges(poly)) {
    // Corners near the segment, and proper crossings.
    const t = ((c[0] - a[0]) * dx + (c[1] - a[1]) * dy) / l2;
    if (t > 0 && t < 1) ts.push(t);
    const ex = d[0] - c[0], ey = d[1] - c[1], den = dx * ey - dy * ex;
    if (den) {
      const u = ((c[0] - a[0]) * ey - (c[1] - a[1]) * ex) / den;
      const v = ((c[0] - a[0]) * dy - (c[1] - a[1]) * dx) / den;
      if (u > 0 && u < 1 && v >= 0 && v <= 1) ts.push(u);
    }
  }
  ts.sort((x, y) => x - y);
  for (let i = 1; i < ts.length; i++) {
    const m = (ts[i - 1] + ts[i]) / 2;
    if (!insideNear(poly, [a[0] + m * dx, a[1] + m * dy])) return false;
  }
  return true;
}

/** Is a drawn object entirely inside the area (its border counts): a worker draws only there. */
export function entityInside(poly, e) {
  const g = e.geometry || {};
  if (e.type === 'point') return !!g.p && insideNear(poly, g.p);
  if (e.type === 'circle') return !!g.c && g.r >= 0 && insideNear(poly, g.c) && insidePolygon(poly, g.c[0], g.c[1]) && boundaryDist(poly, g.c) >= g.r - TOL;
  const v = e.type === 'line' ? [g.a, g.b] : g.v;
  if (!Array.isArray(v) || !v.length || v.some((p) => !Array.isArray(p))) return false;
  if (v.length === 1) return insideNear(poly, v[0]);
  const segs = v.slice(1).map((p, i) => [v[i], p]);
  if (e.type === 'polyline' && g.closed && v.length > 2) segs.push([v[v.length - 1], v[0]]);
  return segs.every(([a, b]) => segmentInside(poly, a, b));
}

/**
 * Which area a drawn object belongs to after areas changed shape: its own area while it still touches it; else the
 * area containing it entirely; else the first area it touches; else none (the whole project). areas: [{ id, poly }].
 */
export function ownerAfter(areas, e, current) {
  const own = areas.find((a) => a.id === current);
  if (own && entityTouches(own.poly, e)) return current;
  return (areas.find((a) => entityInside(a.poly, e)) ?? areas.find((a) => entityTouches(a.poly, e)))?.id ?? null;
}
