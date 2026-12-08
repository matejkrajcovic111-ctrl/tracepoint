// Volume and Area over the scans: one pass over the octree nodes under the outline (full resolution), the visible
// classes only and without points pending deletion, into the grid of volumegrid.js. Runs in a worker thread
// (volumeworker.js) so the server stays responsive.
import { forEachNode, pointLayout, readMetadata } from './octree.js';
import { cellSize, makeVolumeGrid, refine } from './volumegrid.js';

const MAX_HIGHLIGHT_CELLS = 250000;

/** The highlight grid for the browser (heights above the base, which cells count); 2 x 2 blocks merged until it fits. */
function encodeHighlight(cells, cell, maxCells) {
  let { nx, ny } = cells;
  let h = Float32Array.from(cells.h);
  let mask = new Uint8Array(nx * ny);
  for (let i = 0; i < nx * ny; i++) mask[i] = cells.inside[i] && cells.has[i] ? 1 : 0;
  while (nx * ny > maxCells) {
    const nx2 = Math.ceil(nx / 2), ny2 = Math.ceil(ny / 2);
    const h2 = new Float32Array(nx2 * ny2), m2 = new Uint8Array(nx2 * ny2);
    for (let y = 0; y < ny2; y++) for (let x = 0; x < nx2; x++) {
      let s = 0, k = 0;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const sx = 2 * x + dx, sy = 2 * y + dy;
        if (sx >= nx || sy >= ny) continue;
        const i = sy * nx + sx;
        if (mask[i]) { s += h[i]; k++; }
      }
      if (k) { h2[y * nx2 + x] = s / k; m2[y * nx2 + x] = 1; }
    }
    nx = nx2; ny = ny2; h = h2; mask = m2; cell *= 2;
  }
  const bits = Buffer.alloc(Math.ceil((nx * ny) / 8));
  for (let i = 0; i < nx * ny; i++) if (mask[i]) bits[i >> 3] |= 1 << (i & 7);
  return { nx, ny, minX: cells.minX, minY: cells.minY, cell, h: Buffer.from(h.buffer, h.byteOffset, h.byteLength).toString('base64'), mask: bits.toString('base64') };
}

/**
 * dirs: the scans' octree folders; keeps[s](x, y, z): does a point of scan s survive its pending deletions (null:
 * all); classes: LAS codes shown (null: all); outline: [[x, y, z], …] national grid.
 */
export async function computeQuantity({ dirs, keeps = null, classes = null, outline, maxHighlightCells = MAX_HIGHLIGHT_CELLS }) {
  const poly = outline.map(([x, y, z]) => ({ x, y, z }));
  const grid = makeVolumeGrid(poly, cellSize(poly));
  const wanted = classes ? new Set(classes) : null;
  const touches = (min, max) => max[0] >= grid.minX && min[0] <= grid.maxX && max[1] >= grid.minY && min[1] <= grid.maxY;
  for (let s = 0; s < dirs.length; s++) {
    const meta = await readMetadata(dirs[s]);
    const { attributes, bytesPerPoint } = pointLayout(meta);
    const pos = attributes.position.offset, cls = attributes.classification?.offset ?? -1;
    const [sx, sy, sz] = meta.scale, [ox, oy, oz] = meta.offset;
    const keep = keeps?.[s] ?? null;
    await forEachNode(dirs[s], meta, async (buf, n) => {
      for (let i = 0, r = 0; i < n; i++, r += bytesPerPoint) {
        // Without a classification there is nothing to hide (the view shows every point too).
        if (wanted && cls >= 0 && !wanted.has(buf[r + cls] & 31)) continue;
        const p = r + pos;
        const x = buf.readInt32LE(p) * sx + ox, y = buf.readInt32LE(p + 4) * sy + oy, z = buf.readInt32LE(p + 8) * sz + oz;
        if (keep && !keep(x, y, z)) continue;
        grid.add(x, y, z);
      }
    }, () => {}, touches);
  }
  const r = refine(grid).result;
  if (!r.points) return { points: 0 };
  // The outline's own area (exact); the cells only approximate its border. Surface scaled the same way.
  let area = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) area += (poly[j].x + poly[i].x) * (poly[j].y - poly[i].y);
  area = Math.abs(area / 2);
  return {
    above: r.above, below: r.below, area, surface: r.area ? r.surface * (area / r.area) : area, maxHeight: r.maxHeight, maxDepth: r.maxDepth,
    cell: r.cell, points: r.points, emptyShare: r.emptyShare, plane: r.plane,
    highlight: encodeHighlight(r.cells, r.cell, maxHighlightCells),
  };
}
