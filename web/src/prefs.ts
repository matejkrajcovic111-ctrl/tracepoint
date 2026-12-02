// Settings that follow the user to any PC: panel layout, display settings, theme and language live on the server
// (/api/me/prefs). They are loaded once at start-up, read synchronously afterwards, and written back shortly after
// a change. The browser keeps a copy too (theme on the sign-in page; a fallback if the server can't be reached).

const cache = new Map<string, unknown>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const WRITE_DELAY = 800;

/** Settings that used to live only in this browser: moved to the server the first time the user signs in here. */
function legacyKeys(userId: number): Record<string, () => unknown> {
  const json = (k: string) => () => { const v = localStorage.getItem(k); return v === null ? undefined : JSON.parse(v); };
  return {
    theme: () => localStorage.getItem('tp-theme') ?? undefined,
    lang: () => localStorage.getItem('tp-lang') ?? undefined,
    display: json(`tp-display-v1-${userId}`),
  };
}

export async function loadPrefs(userId: number): Promise<void> {
  try {
    const res = await fetch('/api/me/prefs', { credentials: 'same-origin' });
    if (!res.ok) return;
    const data = (await res.json()) as Record<string, unknown>;
    for (const [k, v] of Object.entries(data)) cache.set(k, v);
    for (const [k, read] of Object.entries(legacyKeys(userId))) {
      if (cache.has(k)) continue;
      try { const v = read(); if (v !== undefined) setPref(k, v); } catch { /* unreadable: skip */ }
    }
  } catch { /* offline: run on defaults */ }
}

export function getPref<T>(key: string): T | undefined {
  return cache.get(key) as T | undefined;
}

export function setPref(key: string, value: unknown) {
  cache.set(key, value);
  schedule(key);
}

export function clearPref(key: string) {
  cache.delete(key);
  schedule(key);
}

function schedule(key: string) {
  clearTimeout(timers.get(key));
  timers.set(key, setTimeout(() => { timers.delete(key); void write(key, false); }, WRITE_DELAY));
}

function write(key: string, keepalive: boolean) {
  const url = `/api/me/prefs/${encodeURIComponent(key)}`;
  const headers: Record<string, string> = { 'X-TP': '1' };
  const init: RequestInit = { credentials: 'same-origin', keepalive, headers };
  if (cache.has(key)) {
    headers['Content-Type'] = 'application/json';
    Object.assign(init, { method: 'PUT', body: JSON.stringify({ value: cache.get(key) }) });
  } else {
    init.method = 'DELETE';
  }
  return fetch(url, init).catch(() => { /* next change will try again */ });
}

/** Send what is still waiting now and wait for it (before reloading the page on purpose). */
export async function flushPrefs(): Promise<void> {
  const keys = [...timers.keys()];
  for (const key of keys) clearTimeout(timers.get(key));
  timers.clear();
  await Promise.all(keys.map((key) => write(key, false)));
}

// Leaving the page: send what is still waiting.
addEventListener('pagehide', () => {
  for (const [key, timer] of timers) { clearTimeout(timer); void write(key, true); }
  timers.clear();
});
