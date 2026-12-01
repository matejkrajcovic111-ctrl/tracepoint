// Network traffic of this browser tab to the server, for the small ↓ / ↑ meter in the status bar.
// Down: every resource and request the browser loads (Resource Timing transferSize, which includes the point cloud
// tiles) plus live messages. Up: request bodies, uploads and live messages sent. Import-free core (tested).

const WINDOW_MS = 2000;

export class TrafficMeter {
  private down: { t: number; n: number }[] = [];
  private up: { t: number; n: number }[] = [];
  private total = { down: 0, up: 0 };

  addDown(bytes: number, t = performance.now()) { this.add(this.down, 'down', bytes, t); }
  addUp(bytes: number, t = performance.now()) { this.add(this.up, 'up', bytes, t); }

  private add(list: { t: number; n: number }[], key: 'down' | 'up', bytes: number, t: number) {
    if (!(bytes > 0) || !Number.isFinite(bytes)) return;
    list.push({ t, n: bytes });
    this.total[key] += bytes;
    if (list.length > 5000) list.splice(0, list.length - 5000);
  }

  /** Bytes per second over the last 2 seconds. */
  rates(t = performance.now()): { down: number; up: number } {
    const sum = (list: { t: number; n: number }[]) => {
      while (list.length && list[0].t <= t - WINDOW_MS) list.shift();
      return list.reduce((s, x) => s + x.n, 0) / (WINDOW_MS / 1000);
    };
    return { down: sum(this.down), up: sum(this.up) };
  }

  totals() { return { ...this.total }; }
}

export function fmtRate(bps: number): string {
  if (bps < 1000) return `${Math.round(bps)} B/s`;
  if (bps < 1e6) return `${Math.round(bps / 1000)} kB/s`;
  const mb = bps / 1e6;
  return `${mb < 10 ? (Math.floor(mb * 10) / 10).toFixed(1) : Math.round(mb)} MB/s`; // cut, not rounded: a meter never shows more than there is
}

export const traffic = new TrafficMeter();

let observing = false;
/** Count what the browser downloads (resource timing). Safe to call more than once. */
export function observeTraffic() {
  if (observing || typeof PerformanceObserver === 'undefined') return;
  observing = true;
  try {
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries() as PerformanceResourceTiming[]) traffic.addDown(e.transferSize || e.encodedBodySize || 0);
    });
    po.observe({ type: 'resource', buffered: false });
  } catch { /* old browser: no down count */ }
}
