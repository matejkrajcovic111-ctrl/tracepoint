// HTTPS without a domain (docs/INSTALL.md#https): the installer's own certificate
// authority, one port for https and plain http, the plain side offering the certificate and the way over.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createSession } from '../lib/auth.js';
import { loadConfig } from '../lib/config.js';
import { installSh, startInstance } from './helpers.js';

/** A CA and a server certificate for 127.0.0.1, made by install.sh's own make_tls. */
function makeCerts(dir, names = 'DNS:localhost,IP:127.0.0.1') {
  installSh(`make_tls "${dir.replace(/\\/g, '/')}" "${names}" ""`);
  const f = (n) => path.join(dir, n);
  return { cert: f('server.crt'), key: f('server.key'), ca: f('ca.crt') };
}

/** GET or another method over https, trusting only the test CA. */
function httpsRequest(url, ca, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method, ca, headers, agent: false }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('HTTPS settings', () => {
  it('a certificate and key turn https on, with secure cookies', () => {
    const cfg = loadConfig({ TP_TLS_CERT: '/x/server.crt', TP_TLS_KEY: '/x/server.key', TP_TLS_CA: '/x/ca.crt' });
    assert.deepEqual(cfg.tls, { cert: '/x/server.crt', key: '/x/server.key', ca: '/x/ca.crt' });
    assert.equal(cfg.secureCookies, true);
  });

  it('without them it stays plain http, as before', () => {
    const cfg = loadConfig({});
    assert.equal(cfg.tls, null);
    assert.equal(cfg.secureCookies, false);
  });

  it('a certificate without its key (or the other way) is a clear error', () => {
    assert.throws(() => loadConfig({ TP_TLS_CERT: '/x/server.crt' }), /TP_TLS_CERT and TP_TLS_KEY/);
    assert.throws(() => loadConfig({ TP_TLS_KEY: '/x/server.key' }), /TP_TLS_CERT and TP_TLS_KEY/);
  });
});

describe('one port for https and plain http', () => {
  let inst, certs, dir, ca, port;
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-tls-'));
    certs = makeCerts(dir);
    ca = fs.readFileSync(certs.ca, 'utf8');
    inst = await startInstance({ tls: certs });
    port = new URL(inst.base).port;
  });
  after(async () => { await inst.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  it('serves the app over https with the installer CA', async () => {
    assert.match(inst.base, /^https:/);
    const r = await httpsRequest(`${inst.base}/login`, ca);
    assert.equal(r.status, 200);
    assert.match(r.body, /<title>login<\/title>/);
  });

  it('plain http shows the connect page: it tries https and otherwise offers the certificate', async () => {
    const r = await fetch(`http://127.0.0.1:${port}/project/3?x=1`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/html/);
    const body = await r.text();
    assert.match(body, /https:/);
    assert.match(body, /\/trust\/trust-tracepoint\.cmd/);
    assert.match(body, /\/trust\/tracepoint-ca\.crt/);
  });

  it('plain http hands out the CA certificate', async () => {
    const r = await fetch(`http://127.0.0.1:${port}/trust/tracepoint-ca.crt`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /application\/x-x509-ca-cert/);
    assert.equal((await r.text()).trim(), ca.trim());
  });

  it('the Windows script writes the certificate to %TEMP%\\tracepoint-ca.crt (no stray control characters)', async () => {
    const cmd = await (await fetch(`http://127.0.0.1:${port}/trust/trust-tracepoint.cmd`)).text();
    assert.ok(cmd.includes('set "F=%TEMP%\\tracepoint-ca.crt"'), 'the temp file path');
    assert.deepEqual(cmd.replace(/\r\n/g, '').match(/[\x00-\x1f\x7f]/g), null);
  });

  it('on Windows, the script really writes that certificate (certutil swapped for type, nothing installed)', { skip: process.platform !== 'win32' }, async () => {
    const cmd = await (await fetch(`http://127.0.0.1:${port}/trust/trust-tracepoint.cmd`)).text();
    const dryRun = path.join(dir, 'dry-run.cmd');
    fs.writeFileSync(dryRun, cmd.replace(/^certutil .*$/m, 'type "%F%"').replace(/^pause$/m, ''));
    const out = execFileSync('cmd.exe', ['/d', '/c', dryRun], { encoding: 'utf8' });
    assert.ok(out.replace(/\r/g, '').includes(ca.replace(/\r/g, '').trim()), out);
  });

  it('and a Windows script that trusts it for the current user (no admin rights)', async () => {
    const r = await fetch(`http://127.0.0.1:${port}/trust/trust-tracepoint.cmd`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition'), /attachment; filename="?trust-tracepoint.cmd"?/);
    const cmd = await r.text();
    assert.match(cmd, /certutil -user -addstore Root/);
    for (const line of ca.trim().split('\n')) assert.ok(cmd.includes(`echo ${line.trim()}`), line);
    assert.ok(!/[^\r]\n/.test(cmd), 'Windows line ends');
  });

  it('the same files over https', async () => {
    const r = await httpsRequest(`${inst.base}/trust/tracepoint-ca.crt`, ca);
    assert.equal(r.status, 200);
    assert.equal(r.body.trim(), ca.trim());
  });

  it('other plain-http requests are sent on to https', async () => {
    const r = await fetch(`http://127.0.0.1:${port}/api/projects`, { method: 'POST', redirect: 'manual' });
    assert.equal(r.status, 308);
    assert.equal(r.headers.get('location'), `https://127.0.0.1:${port}/api/projects`);
  });

  it('a session cookie from before HTTPS (not marked secure) is given again as secure-only', async () => {
    const uid = inst.db.prepare(`INSERT INTO users (username, display_name, role, password_hash) VALUES ('old', 'Old', 'worker', 'x')`).run().lastInsertRowid;
    const token = createSession(inst.db, Number(uid), 30);
    const r = await httpsRequest(`${inst.base}/api/session`, ca, { headers: { cookie: `tp_session=${token}` } });
    assert.equal(JSON.parse(r.body).user.username, 'old');
    const set = String(r.headers['set-cookie'] ?? '');
    assert.match(set, new RegExp(`tp_session=${token};`));
    assert.match(set, /; Secure/);
    const none = await httpsRequest(`${inst.base}/api/session`, ca); // not signed in: nothing to give again
    assert.equal(none.headers['set-cookie'], undefined);
  });

  it('live updates (WebSocket) reach the app over https', async () => {
    const status = await new Promise((resolve) => {
      const ws = new WebSocket(`wss://127.0.0.1:${port}/ws`, { ca });
      ws.on('unexpected-response', (req, res) => resolve(res.statusCode));
      ws.on('open', () => resolve('open'));
      ws.on('error', () => {});
    });
    assert.equal(status, 401); // reached the live hub; not signed in
  });
});

describe('trust files without https', () => {
  it('are not there when the installation has no CA', async () => {
    const inst = await startInstance();
    try {
      const r = await fetch(`${inst.base}/trust/tracepoint-ca.crt`);
      assert.equal(r.status, 404);
    } finally { await inst.close(); }
  });
});

describe('a renewed certificate (new address, nearing its end)', () => {
  let inst, dir, certs, ca;
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-tls-renew-'));
    certs = makeCerts(dir, 'DNS:localhost'); // as if 127.0.0.1 were a new address of the server
    ca = fs.readFileSync(certs.ca, 'utf8');
    inst = await startInstance({ tls: certs });
  });
  after(async () => { await inst.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  it('is served without a restart: a certificate without the address is refused, the renewed one is taken', async () => {
    await assert.rejects(httpsRequest(`${inst.base}/login`, ca), /ERR_TLS_CERT_ALTNAME_INVALID|IP: 127\.0\.0\.1 is not in the cert/);
    makeCerts(dir, 'DNS:localhost,IP:127.0.0.1');
    assert.equal(inst.reloadTls(), true);
    assert.equal((await httpsRequest(`${inst.base}/login`, ca)).status, 200);
  });

  it('a half-written certificate is ignored: the server keeps the one it has', async () => {
    fs.writeFileSync(certs.cert, 'not a certificate');
    assert.equal(inst.reloadTls(), false);
    assert.equal((await httpsRequest(`${inst.base}/login`, ca)).status, 200);
  });
});
