// Reading progress out of converter log lines, and upload speed / time left. Pure, unit-tested.

export interface Progress { percent: number; stage: string | null }

const STAGES: Record<string, string> = { COUNTING: 'counting', DISTRIBUTING: 'distributing', INDEXING: 'indexing', CLEANING: 'cleaning' };

/**
 * A ready scan's background normals (the server's normalsState) as a Progress, like a parsed log line: the export
 * and the normals have their own stage, the rebuild none (PotreeConverter's own stages come with its log lines).
 * Waiting or none → null.
 */
export function backgroundProgress(state: { phase: string; percent: number } | null | undefined): Progress | null {
  if (!state || state.phase === 'waiting') return null;
  return { percent: state.percent, stage: state.phase === 'export' || state.phase === 'normals' ? state.phase : null };
}

/**
 * PotreeConverter 2 prints `[ 78%, 63s], [INDEXING: 35%, duration: 20s, …][RAM: …, CPU: 89%]`: the first number is
 * the whole run, the bracket after it the current stage. Cleaning prints `[CLEANING 42%]`, the normals
 * before a conversion `[NORMALS 40%]`, the export of a ready scan for its background normals `[EXPORT 40%]`.
 * Other lines → null.
 */
export function parseProgress(line: string): Progress | null {
  const own = line.match(/^\s*\[(CLEANING|NORMALS|EXPORT)\s+(\d+(?:\.\d+)?)%\]/);
  if (own) return { percent: Number(own[2]), stage: own[1].toLowerCase() };
  const m = line.match(/^\s*\[\s*(\d+(?:\.\d+)?)%\s*,[^\]]*\]\s*,?\s*\[([A-Z]+)\s*:/);
  if (m) return { percent: Number(m[1]), stage: STAGES[m[2]] ?? m[2].toLowerCase() };
  const plain = line.match(/^\s*\[\s*(\d+(?:\.\d+)?)%/);
  return plain ? { percent: Number(plain[1]), stage: null } : null;
}

/** Speed over a sliding window of (time ms, bytes) samples; bytes per second and seconds left. */
export class Rate {
  private samples: [number, number][] = [];
  private windowMs: number;
  constructor(windowMs = 5000) { this.windowMs = windowMs; }

  add(timeMs: number, bytes: number) {
    this.samples.push([timeMs, bytes]);
    while (this.samples.length > 2 && timeMs - this.samples[0][0] > this.windowMs) this.samples.shift();
  }

  /** Bytes per second, or null until there is enough to tell. */
  get speed(): number | null {
    if (this.samples.length < 2) return null;
    const [t0, b0] = this.samples[0], [t1, b1] = this.samples[this.samples.length - 1];
    return t1 - t0 < 250 ? null : ((b1 - b0) * 1000) / (t1 - t0);
  }

  secondsLeft(total: number): number | null {
    const s = this.speed, done = this.samples.at(-1)?.[1] ?? 0;
    return s && s > 0 ? Math.max(0, (total - done) / s) : null;
  }
}

export function fmtDuration(sec: number): string {
  const s = Math.round(sec);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}
