// Security hardening (2026-12-01): live updates only from tracepoint's own pages, a Content-Security-Policy, sign-in
// that does not tell which user names exist, sessions that end when unused, throttled password changes, password rules.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import WebSocket from 'ws';
import { client, startInstance, teamProject } from './helpers.js';

/** Opens the live connection with this cookie and Origin; resolves 'open' or the refusing HTTP status. */
function liveStatus(base, cookie, origin) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws`, { headers: { cookie, ...(origin ? { origin } : {}) } });
    ws.on('open', () => { ws.close(); resolve('open'); });
    ws.on('unexpected-response', (req, res) => resolve(res.statusCode));
    ws.on('error', () => resolve('error'));
  });
}

describe('Content-Security-Policy: only tracepoint\'s own scripts run', () => {
  let inst;
  before(async () => { inst = await startInstance(); });
  after(() => inst.close());

  it('is sent with the pages and the API', async () => {
    for (const url of ['/login', '/api/session', '/navod']) {
      const csp = (await fetch(inst.base + url)).headers.get('content-security-policy') ?? '';
      const dir = Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
      assert.deepEqual(dir['default-src'], ["'self'"], url);
      assert.deepEqual(dir['script-src'], ["'self'", "'wasm-unsafe-eval'"], url); // no inline scripts, no eval
      assert.deepEqual(dir['object-src'], ["'none'"], url);
      assert.deepEqual(dir['frame-ancestors'], ["'none'"], url);
      assert.deepEqual(dir['frame-src'], ['https://www.google.com'], url); // the map window's Google Maps
      assert.deepEqual(dir['base-uri'], ["'self'"], url);
    }
  });

  it('the pages have no inline scripts (they would not run)', () => {
    for (const page of ['web/index.html', 'web/login.html', 'web/public/gmaps.html']) {
      const html = fs.readFileSync(page, 'utf8');
      assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, page);
    }
  });
});

describe('live updates: only from tracepoint\'s own pages', () => {
  let inst, team;
  before(async () => { inst = await startInstance(); team = await teamProject(inst); });
  after(() => inst.close());

  it('opens from the same address (the app), or without an Origin (not a browser page)', async () => {
    const host = new URL(inst.base).host;
    assert.equal(await liveStatus(inst.base, team.master.cookie, `http://${host}`), 'open');
    assert.equal(await liveStatus(inst.base, team.master.cookie, null), 'open');
  });

  it('a page of another site or another port of the same server is refused, even with the session cookie', async () => {
    const { hostname, port } = new URL(inst.base);
    assert.equal(await liveStatus(inst.base, team.master.cookie, `http://${hostname}:${Number(port) + 1}`), 403);
    assert.equal(await liveStatus(inst.base, team.master.cookie, 'https://evil.example'), 403);
  });
});

describe('sign-in does not tell which user names exist', () => {
  let inst;
  before(async () => { inst = await startInstance(); await teamProject(inst); });
  after(() => inst.close());

  it('an unknown name takes as long as a wrong password (both check a password hash)', async () => {
    const time = async (username) => {
      const t = performance.now();
      const r = await client(inst.base).post('/api/login', { username, password: 'wrong-password-1' });
      assert.equal(r.status, 401);
      return performance.now() - t;
    };
    const known = Math.min(await time('jano'), await time('jano'));
    const unknown = Math.min(await time('nobody-1'), await time('nobody-2'));
    assert.ok(unknown > known * 0.5, `unknown ${unknown.toFixed(0)} ms, known ${known.toFixed(0)} ms`);
  });
});

describe('passwords and sessions', () => {
  let inst, team;
  before(async () => { inst = await startInstance(); team = await teamProject(inst); });
  after(() => inst.close());

  it('a password has at least 10 characters and does not contain the user name', async () => {
    const add = (username, password) => team.master.post('/api/users', { username, password });
    assert.equal((await add('fero', 'short-pw9')).status, 400);
    assert.match((await add('fero', 'xxfero2026xx')).data.error, /user name/);
    assert.equal((await add('fero', 'long-enough-1')).status, 201);
  });

  it('a wrong current password on a password change is throttled like sign-in', async () => {
    const eva = client(inst.base);
    await eva.post('/api/login', { username: 'eva', password: 'worker-pass-1' });
    let last;
    for (let i = 0; i < 11; i++) last = await eva.post('/api/me/password', { current: `guess-${i}-xxxx`, password: 'new-password-1' });
    assert.equal(last.status, 429);
  });

  it('a session unused for 7 days ends (TP_SESSION_IDLE_DAYS); using it keeps it going', async () => {
    const jano = client(inst.base);
    await jano.post('/api/login', { username: 'jano', password: 'worker-pass-1' });
    assert.equal((await jano.get('/api/session')).data.user?.username, 'jano');
    const ago = (days) => Date.now() - days * 86400e3;
    inst.db.prepare('UPDATE sessions SET last_used_at = ?').run(ago(6));
    assert.equal((await jano.get('/api/session')).data.user?.username, 'jano'); // 6 days: still on, and now fresh
    const used = inst.db.prepare('SELECT MAX(last_used_at) AS t FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = ?)').get('jano').t;
    assert.ok(used > ago(1), 'using the session refreshed it');
    inst.db.prepare('UPDATE sessions SET last_used_at = ? WHERE user_id = (SELECT id FROM users WHERE username = ?)').run(ago(8), 'jano');
    assert.equal((await jano.get('/api/session')).data.user, null);
  });
});
