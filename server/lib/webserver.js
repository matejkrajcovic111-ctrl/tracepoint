// The web server. Plain http by default. With a certificate (TP_TLS_CERT, TP_TLS_KEY; install.sh makes them with its
// own certificate authority) one port serves both: a TLS handshake (first byte 0x16) goes to https, anything else to
// a small plain-http side. That side gives out the trust files (/trust/…, from the app) and otherwise a connect page
// that tries https and goes on there once this computer trusts the certificate (docs/INSTALL.md, HTTPS).
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

const TLS_HANDSHAKE = 0x16;

/**
 * @param {import('express').Express} app
 * @param {{ cert: string, key: string } | null} tls  file paths, or null for plain http
 * @returns {{ server: net.Server, web: http.Server, scheme: 'http' | 'https', reloadTls: () => boolean }}
 *   listen on server; attach WebSockets to web. reloadTls takes the certificate files again (true when taken).
 */
export function createWebServer(app, tls) {
  if (!tls) {
    const server = http.createServer(app);
    return { server, web: server, scheme: 'http', reloadTls: () => false };
  }
  const secure = https.createServer({ cert: fs.readFileSync(tls.cert), key: fs.readFileSync(tls.key) }, app);
  // A renewed certificate (tools/tls-renew.sh: a new address of the server, or near its end) is taken without a
  // restart. A half-written or mismatched pair is refused and the current one kept; the next change tries again.
  const reloadTls = () => {
    try {
      secure.setSecureContext({ cert: fs.readFileSync(tls.cert), key: fs.readFileSync(tls.key) });
      return true;
    } catch {
      return false;
    }
  };
  const onCertChange = (now, before) => {
    if (now.mtimeMs !== before.mtimeMs && reloadTls()) console.log('HTTPS: renewed certificate taken');
  };
  fs.watchFile(tls.cert, { interval: 30_000, persistent: false }, onCertChange);
  const plain = http.createServer((req, res) => {
    if (req.url.startsWith('/trust/')) return app(req, res);
    const target = `https://${req.headers.host ?? ''}${req.url}`;
    if (req.method === 'GET' || req.method === 'HEAD') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : connectPage());
    }
    res.writeHead(308, { Location: target }).end();
  });
  plain.on('upgrade', (req, socket) => socket.destroy());

  const server = net.createServer((socket) => {
    socket.setTimeout(30_000, () => socket.destroy());
    socket.once('data', (first) => {
      socket.setTimeout(0);
      socket.pause();
      socket.unshift(first);
      (first[0] === TLS_HANDSHAKE ? secure : plain).emit('connection', socket);
      process.nextTick(() => socket.resume());
    });
    socket.on('error', () => {});
  });
  // Closing: stop the inner servers' idle keep-alive connections too.
  const close = server.close.bind(server);
  server.close = (cb) => {
    fs.unwatchFile(tls.cert, onCertChange);
    close(cb);
    for (const s of [secure, plain]) s.closeIdleConnections();
    return server;
  };
  return { server, web: secure, scheme: 'https', reloadTls };
}

/** The page plain http shows: on to https when this computer trusts the certificate, else how to trust it. */
function connectPage() {
  return `<!doctype html>
<html lang="sk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>tracepoint</title>
<style>
:root { color-scheme: light dark; --bg: #e4e4e4; --surface: #f4f4f4; --text: #1d1e20; --dim: #55585e; --line: #c9cacc; --accent: #1f6fc0; }
@media (prefers-color-scheme: dark) { :root { --bg: #1c1d1f; --surface: #26272a; --text: #e2e3e5; --dim: #a2a5ab; --line: #3a3b3f; --accent: #5aa9f0; } }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--text); font: 14px/1.55 "Segoe UI", system-ui, sans-serif; }
main { max-width: 520px; margin: 16px; padding: 20px 24px; background: var(--surface); border: 1px solid var(--line); border-radius: 4px; }
h1 { font-size: 17px; margin: 0 0 10px; }
ol { padding-left: 20px; margin: 8px 0 12px; }
a { color: var(--accent); }
.en { color: var(--dim); font-size: 13px; border-top: 1px solid var(--line); margin-top: 14px; padding-top: 10px; }
#wait { color: var(--dim); }
</style>
</head>
<body>
<main>
<p id="wait">Pripájam sa cez zabezpečené spojenie… / Connecting securely…</p>
<div id="help" hidden>
<h1>Prvé otvorenie na tomto počítači</h1>
<p>tracepoint používa zabezpečené spojenie s vlastným certifikátom servera. Tento počítač mu musí raz dôverovať:</p>
<ol>
<li>Stiahnite <a href="/trust/trust-tracepoint.cmd">trust-tracepoint.cmd</a> a spustite ho. Windows sa opýta, či certifikát nainštalovať: <b>Áno</b>. Netreba práva správcu.</li>
<li>Zatvorte a znova otvorte prehliadač a otvorte túto adresu.</li>
</ol>
<p>Iný systém: <a href="/trust/tracepoint-ca.crt">certifikát servera (tracepoint-ca.crt)</a> pridajte medzi dôveryhodné koreňové certifikáty.</p>
<p>Už ste to na tomto počítači urobili? Server mohol práve zmeniť adresu a pripravuje si nový certifikát: o pár minút stránku obnovte.</p>
<div class="en">
<b>First time on this computer.</b> tracepoint uses a secure connection with the server's own certificate; trust it
once: run <a href="/trust/trust-tracepoint.cmd">trust-tracepoint.cmd</a> (Windows asks to install the certificate:
Yes; no admin rights needed), then restart the browser and open this address again. Other systems: add
<a href="/trust/tracepoint-ca.crt">tracepoint-ca.crt</a> to the trusted root certificates. Done that already? The server
may have just changed its address and is making a new certificate: reload in a few minutes.
</div>
</div>
</main>
<script>
(function () {
  var target = 'https://' + location.host + location.pathname + location.search + location.hash;
  var help = function () { document.getElementById('wait').hidden = true; document.getElementById('help').hidden = false; };
  var timer = setTimeout(help, 4000);
  fetch('https://' + location.host + '/trust/ping', { mode: 'no-cors', cache: 'no-store' })
    .then(function () { clearTimeout(timer); location.replace(target); }, function () { clearTimeout(timer); help(); });
})();
</script>
</body>
</html>
`;
}
