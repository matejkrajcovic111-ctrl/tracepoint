// The grid behind Volume and Area (from opcviewer's viewer/opcviewer-grid.js, the owner's own implementation): cells
// over the outlined area, each holding the mean height of the points in it, measured against a plane fitted through
// the clicked outline points (the ground around a pile). Plain arithmetic, no dependencies.

/** Cells cellSize() aims for at most (5 cm over ~40,000 m²), and the hard limit with room for rounding up. */
const FIT_CELLS = 16e6;
export const MAX_CELLS = 16.5e6;

/** poly: [{ x, y, z }] (at least 3), cell: metres. */
export function makeVolumeGrid(poly, cell) {
  const n = poly.length;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, cx = 0, cy = 0, cz = 0;
  for (const p of poly) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    cx += p.x / n; cy += p.y / n; cz += p.z / n;
  }
  // Least-squares plane z = cz + a (x - cx) + b (y - cy) through the outline points.
  let sxx = 0, sxy = 0, syy = 0, sxz = 0, syz = 0;
  for (const p of poly) {
    const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz;
    sxx += dx * dx; sxy += dx * dy; syy += dy * dy; sxz += dx * dz; syz += dy * dz;
  }
  const det = sxx * syy - sxy * sxy;
  let a = 0, b = 0;
  if (det !== 0 && Math.abs(det) > 1e-9 * (sxx + syy) * (sxx + syy)) {
    a = (sxz * syy - syz * sxy) / det;
    b = (syz * sxx - sxz * sxy) / det;
  }
  const nx = Math.max(1, Math.ceil((maxX - minX) / cell)), ny = Math.max(1, Math.ceil((maxY - minY) / cell));
  if (!(nx * ny <= MAX_CELLS)) throw new Error('The outline is too large for a volume.');
  const sum = new Float64Array(nx * ny), cnt = new Uint32Array(nx * ny), inside = new Uint8Array(nx * ny);
  // Which cell centres are inside the outline (even-odd rule), row by row: the edges' crossings of the row, sorted.
  let insideCount = 0;
  const xs = [];
  for (let iy = 0; iy < ny; iy++) {
    const py = minY + (iy + 0.5) * cell;
    xs.length = 0;
    for (let k = 0, j = n - 1; k < n; j = k++) {
      if ((poly[k].y > py) !== (poly[j].y > py)) xs.push((poly[j].x - poly[k].x) * (py - poly[k].y) / (poly[j].y - poly[k].y) + poly[k].x);
    }
    if (!xs.length) continue;
    xs.sort((p, q) => p - q);
    let left = 0;
    for (let ix = 0; ix < nx; ix++) {
      const px = minX + (ix + 0.5) * cell;
      while (left < xs.length && !(px < xs[left])) left++;
      if ((xs.length - left) % 2) { inside[iy * nx + ix] = 1; insideCount++; }
    }
  }
  let used = 0;
  const at = (x, y) => {
    const ix = Math.floor((x - minX) / cell), iy = Math.floor((y - minY) / cell);
    if (ix < 0 || iy < 0 || ix >= nx || iy >= ny) return -1;
    const idx = iy * nx + ix;
    return inside[idx] ? idx : -1;
  };
  const grid = {
    minX, minY, maxX, maxY, cell,
    add(x, y, z) { const i = at(x, y); if (i >= 0) { sum[i] += z; cnt[i]++; used++; } },
    addCell(x, y, zSum, k) { const i = at(x, y); if (i >= 0) { sum[i] += zSum; cnt[i] += k; used += k; } },
    /** The same data on a grid with cells twice the size (the scan is not dense enough for this one). */
    coarser() {
      const g = makeVolumeGrid(poly, cell * 2);
      for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
        const i = iy * nx + ix;
        if (cnt[i]) g.addCell(minX + (ix + 0.5) * cell, minY + (iy + 0.5) * cell, sum[i], cnt[i]);
      }
      return g;
    },
    finish() {
      const h = new Float64Array(nx * ny), has = new Uint8Array(nx * ny);
      let empty = 0;
      for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
        const i = iy * nx + ix;
        if (!inside[i]) continue;
        if (cnt[i]) { h[i] = sum[i] / cnt[i] - (cz + a * (minX + (ix + 0.5) * cell - cx) + b * (minY + (iy + 0.5) * cell - cy)); has[i] = 1; } else empty++;
      }
      // Cells with no points (holes in the scan): the average of their neighbours.
      for (let pass = 0, left = empty; pass < 60 && left > 0; pass++) {
        const fills = [];
        for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
          const i = iy * nx + ix;
          if (!inside[i] || has[i]) continue;
          let s = 0, m = 0;
          if (ix > 0 && has[i - 1]) { s += h[i - 1]; m++; }
          if (ix < nx - 1 && has[i + 1]) { s += h[i + 1]; m++; }
          if (iy > 0 && has[i - nx]) { s += h[i - nx]; m++; }
          if (iy < ny - 1 && has[i + nx]) { s += h[i + nx]; m++; }
          if (m) fills.push(i, s / m);
        }
        if (!fills.length) break;
        for (let f = 0; f < fills.length; f += 2) { h[fills[f]] = fills[f + 1]; has[fills[f]] = 1; left--; }
      }
      // Slope of a cell's surface along one axis (central difference where both neighbours count).
      const slope = (i, ok1, ok2, d) => {
        const p = ok1 && has[i - d], q = ok2 && has[i + d];
        return p && q ? (h[i + d] - h[i - d]) / (2 * cell) : q ? (h[i + d] - h[i]) / cell : p ? (h[i] - h[i - d]) / cell : 0;
      };
      let above = 0, below = 0, maxH = 0, maxD = 0, surface = 0;
      for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
        const i = iy * nx + ix;
        if (!inside[i] || !has[i]) continue;
        if (h[i] > 0) above += h[i]; else below -= h[i];
        if (h[i] > maxH) maxH = h[i];
        if (-h[i] > maxD) maxD = -h[i];
        // Heights are above the base plane: the real slope adds the plane's own.
        const gx = slope(i, ix > 0, ix < nx - 1, 1) + a, gy = slope(i, iy > 0, iy < ny - 1, nx) + b;
        surface += Math.sqrt(1 + gx * gx + gy * gy);
      }
      const ca = cell * cell;
      return {
        above: above * ca, below: below * ca, area: insideCount * ca, surface: surface * ca, maxHeight: maxH, maxDepth: maxD,
        cell, points: used, emptyShare: insideCount ? empty / insideCount : 0, plane: { cx, cy, cz, a, b },
        cells: { nx, ny, minX, minY, h, has, inside },
      };
    },
  };
  return grid;
}

/** 5 cm (finer for small outlines: about 400 cells across, at least 1 cm), coarser only where the grid would not fit, never over 50 cm. */
export function cellSize(poly, maxCells = FIT_CELLS) {
  let area = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) area += (poly[j].x + poly[i].x) * (poly[j].y - poly[i].y);
  area = Math.abs(area / 2);
  const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y);
  const bw = Math.max(...xs) - Math.min(...xs), bh = Math.max(...ys) - Math.min(...ys);
  return Math.min(0.5, Math.max(0.01, Math.min(0.05, Math.sqrt(area) / 400), Math.sqrt(bw * bh / maxCells)));
}

/** Finish a filled grid; while it is finer than the scan (many empty cells), halve its resolution (up to 4 times). */
export function refine(grid) {
  let r = grid.finish();
  for (let pass = 0; pass < 4 && r.points && r.emptyShare > 0.08; pass++) {
    const g2 = grid.coarser(), r2 = g2.finish();
    if (r2.emptyShare >= r.emptyShare) break; // a real hole in the scan, not resolution
    grid = g2; r = r2;
  }
  return { grid, result: r };
}
