// WebSocket client for live updates; reconnects with backoff and reports its state.
import { traffic } from './traffic';

export type LiveMessage = { type: string; [k: string]: unknown };
type Listener = (msg: LiveMessage) => void;

export function connectLive(onState: (online: boolean) => void) {
  const listeners = new Set<Listener>();
  let ws: WebSocket | null = null;
  let delay = 1000;
  let closed = false;

  const open = () => {
    if (closed) return;
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.onopen = () => { delay = 1000; onState(true); };
    ws.onmessage = (e) => {
      traffic.addDown(typeof e.data === 'string' ? e.data.length : 0);
      let msg: LiveMessage;
      try { msg = JSON.parse(e.data); } catch { return; }
      for (const l of listeners) l(msg);
      dispatchEvent(new Event('tp-redraw')); // the 3D view draws only when told (viewer/redraw.ts)
    };
    ws.onclose = (e) => {
      onState(false);
      if (e.code === 4001) { location.href = '/login'; return; }
      setTimeout(open, delay);
      delay = Math.min(delay * 2, 15000);
    };
  };
  open();

  return {
    on(l: Listener) { listeners.add(l); return () => listeners.delete(l); },
    close() { closed = true; ws?.close(); },
  };
}
