// The map window's script (gmaps.html; a file of its own: the Content-Security-Policy runs no inline scripts).
const ch = new BroadcastChannel('tp-gmaps');
const frame = document.getElementById('frame'), full = document.getElementById('full'), what = document.getElementById('what');
function show(m) {
  if (!m || typeof m.embed !== 'string' || !m.embed.startsWith('https://www.google.com/maps')) return;
  if (frame.src !== m.embed) frame.src = m.embed;
  if (typeof m.full === 'string' && m.full.startsWith('https://www.google.com/maps')) full.href = m.full;
  full.textContent = String(m.linkText || 'Open in Google Maps');
  what.textContent = String(m.label || '');
  document.title = `tracepoint · ${m.label || 'Google Maps'}`;
}
ch.onmessage = (e) => {
  if (e.data && e.data.type === 'show') { show(e.data); ch.postMessage({ type: 'ack', id: e.data.id }); }
};
try { show(JSON.parse(decodeURIComponent(location.hash.slice(1)))); } catch { /* opened without a spot */ }
