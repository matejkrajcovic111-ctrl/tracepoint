// The one map window (web/public/gmaps.html): Google's map or Street View inside a tracepoint page, so a later
// Ctrl+M / Ctrl+Shift+M moves the window already open (on another monitor, say) instead of opening another. Google's
// own pages cut the window off from tracepoint once it has navigated to them; our page keeps listening.
export interface MapSpot { embed: string; full: string; label: string; linkText: string }

const NAME = 'tracepoint-google-maps';
let channel: BroadcastChannel | null = null;

/** Show the spot in the open map window, or open one. false: the browser blocked the window. */
export async function showInMapWindow(spot: MapSpot): Promise<boolean> {
  channel ??= new BroadcastChannel('tp-gmaps');
  const ch = channel;
  const id = `${Date.now()}-${Math.random()}`;
  const answered = new Promise<boolean>((resolve) => {
    const on = (e: MessageEvent) => {
      if (e.data?.type === 'ack' && e.data.id === id) { ch.removeEventListener('message', on); resolve(true); }
    };
    ch.addEventListener('message', on);
    setTimeout(() => { ch.removeEventListener('message', on); resolve(false); }, 250);
  });
  ch.postMessage({ type: 'show', id, ...spot });
  if (await answered) return true;
  // No window answered (none open yet, or it was closed): open it (still within the click's permission to open one).
  const w = window.open(`/gmaps.html#${encodeURIComponent(JSON.stringify(spot))}`, NAME, 'popup,width=1280,height=860');
  return !!w;
}
