// Point cloud export: one LAS file from one or several scans (merged), every point or those inside a box or a work
// area, every class or chosen ones. Full resolution, national-grid coordinates (the scans' own LAS scale and offset;
// other scans re-quantised into the first one's).
import { spawn } from 'node:child_process';
import { LasWriter } from './las.js';
import { forEachNode, pointLayout, readMetadata } from './octree.js';

/**
 * dirs: octree folders; inside(x, y, z): keep a point (null: all); touches(min, max): skip octree nodes that cannot
 * hold a kept point; classes: LAS codes to keep (null: all). { points }.
 */
export async function exportPointsToLas({ dirs, out, inside = null, keeps = null, touches = null, classes = null, onProgress = () => {} }) {
  const metas = await Promise.all(dirs.map((d) => readMetadata(d)));
  const writer = await LasWriter.create(out, metas[0]);
  const wanted = classes ? new Set(classes) : null;
  try {
    for (let s = 0; s < dirs.length; s++) {
      const meta = metas[s];
      const { attributes, bytesPerPoint } = pointLayout(meta);
      const pos = attributes.position.offset, cls = attributes.classification?.offset ?? -1;
      const [sx, sy, sz] = meta.scale, [ox, oy, oz] = meta.offset;
      // This scan's pending deletions (instant cleaning) on top of the shared inside test.
      const kept = keeps?.[s] ?? null;
      const test = kept && inside ? (x, y, z) => inside(x, y, z) && kept(x, y, z) : (kept ?? inside);
      await forEachNode(dirs[s], meta, async (buf, n) => {
        await writer.write(buf, n, (i) => {
          const r = i * bytesPerPoint;
          if (wanted && !wanted.has(cls >= 0 ? buf[r + cls] & 31 : 0)) return false;
          if (!test) return true;
          const p = r + pos;
          return test(buf.readInt32LE(p) * sx + ox, buf.readInt32LE(p + 4) * sy + oy, buf.readInt32LE(p + 8) * sz + oz);
        }, null, s === 0 ? null : meta);
      }, (f) => onProgress((s + f) / dirs.length), touches);
    }
  } finally {
    await writer.close();
  }
  onProgress(1);
  return { points: writer.count };
}

/** LAS → LAZ with tools/las2laz.py (laspy + lazrs) and the given Python. onProgress(0…1). */
export function lasToLaz({ python, script, src, dst, onProgress = () => {} }) {
  return new Promise((resolve, reject) => {
    const p = spawn(python, [script, src, dst], { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    p.stdout.on('data', (d) => {
      for (const m of String(d).matchAll(/PROGRESS (\d+) (\d+)/g)) onProgress(Number(m[1]) / Math.max(1, Number(m[2])));
    });
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    p.on('error', (e) => reject(new Error(`LAZ compression could not start (${python}): ${e.message}`)));
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`LAZ compression failed: ${err.trim().split('\n').at(-1) || `exit ${code}`}`))));
  });
}
