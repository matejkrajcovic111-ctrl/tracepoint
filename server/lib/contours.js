// Contours: lines of equal height over a grid of heights at cell centres (marching squares), chained into polylines
// and thinned (Douglas-Peucker). Cells without a height (NaN: outside the outline) end the lines there.

/** Every multiple of the interval strictly inside [min, max]. */
export function contourLevels(min, max, interval) {
  const out = [];
  for (let k = Math.ceil(min / interval - 1e-9); k * interval <= max + 1e-9; k++) {
    const z = Math.round(k * interval * 1e6) / 1e6;
    if (z > min && z < max) out.push(z);
  }
  return out;
}

// Which edges of a square the line crosses, per corner case (bit 0 bottom-left, 1 bottom-right, 2 top-right,
// 3 top-left above the level); edges 0 bottom, 1 right, 2 top, 3 left. Saddles (5, 10) are settled by the centre.
const CASES = [[], [[3, 0]], [[0, 1]], [[3, 1]], [[1, 2]], null, [[0, 2]], [[3, 2]], [[2, 3]], [[0, 2]], null, [[1, 2]], [[1, 3]], [[0, 1]], [[3, 0]], []];

/** Thin a line, keeping every vertex further than tol from the simplified one. */
function simplify(v, tol) {
  if (v.length < 3) return v;
  const keep = new Uint8Array(v.length);
  keep[0] = keep[v.length - 1] = 1;
  const stack = [[0, v.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = v[a], [bx, by] = v[b];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
    let far = -1, dmax = tol;
    for (let i = a + 1; i < b; i++) {
      const d = len ? Math.abs((v[i][0] - ax) * dy - (v[i][1] - ay) * dx) / len : Math.hypot(v[i][0] - ax, v[i][1] - ay);
      if (d > dmax) { dmax = d; far = i; }
    }
    if (far >= 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  return v.filter((_, i) => keep[i]);
}

/**
 * g: { values (heights at cell centres, row by row from y0; NaN = none), nx, ny, x0, y0, cell }; levels: heights.
 * [{ z, v: [[x, y], …], closed }]. tol: how far thinning may move the line (default a tenth of a cell).
 */
export function traceContours(g, levels, tol = g.cell / 10) {
  const { values, nx, ny, x0, y0, cell } = g;
  const out = [];
  const px = (ix) => x0 + (ix + 0.5) * cell, py = (iy) => y0 + (iy + 0.5) * cell;
  for (const z of levels) {
    const pt = new Map(); // edge key → [x, y]
    const nb = new Map(); // edge key → neighbouring edge keys (1 at the grid's / outline's border, else 2)
    const link = (a, b) => {
      if (!nb.has(a)) nb.set(a, []);
      if (!nb.has(b)) nb.set(b, []);
      nb.get(a).push(b); nb.get(b).push(a);
    };
    for (let iy = 0; iy < ny - 1; iy++) for (let ix = 0; ix < nx - 1; ix++) {
      const i = iy * nx + ix;
      const c = [values[i], values[i + 1], values[i + nx + 1], values[i + nx]];
      if (c.some(Number.isNaN)) continue;
      const k = (c[0] >= z) | ((c[1] >= z) << 1) | ((c[2] >= z) << 2) | ((c[3] >= z) << 3);
      let segs = CASES[k];
      if (!segs) {
        const centre = (c[0] + c[1] + c[2] + c[3]) / 4 >= z;
        segs = k === 5 ? (centre ? [[0, 1], [2, 3]] : [[3, 0], [1, 2]]) : (centre ? [[3, 0], [1, 2]] : [[0, 1], [2, 3]]);
      }
      if (!segs.length) continue;
      // Edge keys shared with the neighbouring squares, and where the level crosses each edge.
      const edge = (e) => {
        const [a, b, key, x, y, horizontal] = e === 0 ? [c[0], c[1], 2 * i, ix, iy, true] : e === 1 ? [c[1], c[2], 2 * (i + 1) + 1, ix + 1, iy, false]
          : e === 2 ? [c[3], c[2], 2 * (i + nx), ix, iy + 1, true] : [c[0], c[3], 2 * i + 1, ix, iy, false];
        if (!pt.has(key)) {
          const t = (z - a) / (b - a);
          pt.set(key, horizontal ? [px(x) + t * cell, py(y)] : [px(x), py(y) + t * cell]);
        }
        return key;
      };
      for (const [e1, e2] of segs) link(edge(e1), edge(e2));
    }
    // Walk the chains: open ones from their ends first, then the rings.
    const seen = new Set();
    const walk = (start) => {
      const keys = [start];
      seen.add(start);
      for (let cur = start; ;) {
        const next = nb.get(cur).find((k) => !seen.has(k));
        if (next === undefined) break;
        seen.add(next); keys.push(next); cur = next;
      }
      return keys;
    };
    for (const [k, list] of nb) {
      if (list.length !== 1 || seen.has(k)) continue;
      const v = simplify(walk(k).map((key) => pt.get(key)), tol);
      if (v.length >= 2) out.push({ z, v, closed: false });
    }
    for (const k of nb.keys()) {
      if (seen.has(k)) continue;
      const ring = walk(k).map((key) => pt.get(key));
      if (ring.length < 3) continue;
      // Thin a ring as two halves (start and the vertex furthest from it stay).
      let far = 0, dmax = -1;
      ring.forEach((p, j) => { const d = Math.hypot(p[0] - ring[0][0], p[1] - ring[0][1]); if (d > dmax) { dmax = d; far = j; } });
      const v = [...simplify(ring.slice(0, far + 1), tol), ...simplify([...ring.slice(far), ring[0]], tol).slice(1, -1)];
      if (v.length >= 3) out.push({ z, v, closed: true });
    }
  }
  return out;
}
