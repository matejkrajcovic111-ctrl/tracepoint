// The k nearest of many: a bounded max-heap keeps the k smallest distances seen (n log k instead of sorting all n).
// Used for the point labels: the 300 nearest of a drawing's points, re-chosen a few times a second.

/** Indexes 0..n-1 of the k smallest dist(i), smallest first; equal distances in index order. */
export function nearestK(n: number, dist: (i: number) => number, k: number): number[] {
  if (k <= 0 || n <= 0) return [];
  const d = new Float64Array(Math.min(k, n));
  const ix = new Int32Array(d.length);
  let size = 0;
  // a after b in the result: larger distance, or the same distance and a later index.
  const after = (da: number, ia: number, db: number, ib: number) => da > db || (da === db && ia > ib);
  const swap = (a: number, b: number) => {
    const td = d[a]; d[a] = d[b]; d[b] = td;
    const ti = ix[a]; ix[a] = ix[b]; ix[b] = ti;
  };
  for (let i = 0; i < n; i++) {
    const v = dist(i);
    if (size < d.length) {
      // Add at the bottom and sift up.
      let c = size++;
      d[c] = v; ix[c] = i;
      while (c > 0) {
        const p = (c - 1) >> 1;
        if (!after(d[c], ix[c], d[p], ix[p])) break;
        swap(c, p); c = p;
      }
    } else if (after(d[0], ix[0], v, i)) {
      // Nearer than the farthest kept: replace the root and sift down.
      d[0] = v; ix[0] = i;
      let p = 0;
      for (;;) {
        const l = 2 * p + 1, r = l + 1;
        let m = p;
        if (l < size && after(d[l], ix[l], d[m], ix[m])) m = l;
        if (r < size && after(d[r], ix[r], d[m], ix[m])) m = r;
        if (m === p) break;
        swap(p, m); p = m;
      }
    }
  }
  const order = Array.from({ length: size }, (_, j) => j);
  order.sort((a, b) => d[a] - d[b] || ix[a] - ix[b]);
  return order.map((j) => ix[j]);
}
