// Live updates over one WebSocket per browser tab (/ws). The connection is authenticated with the
// session cookie; messages are JSON. The server only pushes for now; clients send pings.
import { WebSocketServer } from 'ws';
import { COOKIE, parseCookies, sessionUser } from './auth.js';

export function createLiveHub({ db, sessionIdleDays = 7 }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const clients = new Set(); // { ws, user }

  wss.on('connection', (ws, user) => {
    const client = { ws, user, alive: true };
    clients.add(client);
    ws.on('pong', () => { client.alive = true; });
    ws.on('message', () => { /* client → server messages arrive in a later step */ });
    ws.on('close', () => clients.delete(client));
    ws.send(JSON.stringify({ type: 'hello', user: { id: user.id, role: user.role } }));
  });

  const heartbeat = setInterval(() => {
    for (const c of clients) {
      if (!c.alive) { c.ws.terminate(); clients.delete(c); continue; }
      c.alive = false;
      c.ws.ping();
    }
  }, 30e3);
  heartbeat.unref();

  return {
    attach(server) {
      server.on('upgrade', (req, socket, head) => {
        if (new URL(req.url, 'http://x').pathname !== '/ws') return socket.destroy();
        // Only tracepoint's own pages: a browser sends the session cookie also from another site, or from another
        // port of the same server (the same "site" to the browser), so the page's Origin must be this address.
        if (req.headers.origin !== undefined) {
          let own = false;
          try { own = new URL(req.headers.origin).host === req.headers.host; } catch { /* "null" or not an address */ }
          if (!own) {
            socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
            return socket.destroy();
          }
        }
        const user = sessionUser(db, parseCookies(req.headers.cookie)[COOKIE], { idleDays: sessionIdleDays });
        if (!user) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          return socket.destroy();
        }
        wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, user));
      });
    },
    /** Send msg to every connected user for whom filter(user) is true. */
    send(filter, msg) {
      const data = JSON.stringify(msg);
      for (const c of clients) if (filter(c.user) && c.ws.readyState === 1) c.ws.send(data);
    },
    /** Close connections of a user (signed out, deactivated). */
    drop(userId) {
      for (const c of clients) if (c.user.id === userId) c.ws.close(4001, 'signed out');
    },
    close() {
      clearInterval(heartbeat);
      for (const c of clients) c.ws.terminate();
      wss.close();
    },
    get size() { return clients.size; },
  };
}
