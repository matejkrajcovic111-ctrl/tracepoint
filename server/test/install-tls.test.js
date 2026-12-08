// install.sh's HTTPS certificates (make_tls, tls_names, set_env), run in bash as the installer runs them.
import { after, describe, it } from 'node:test';
import { installSh } from './helpers.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A throwaway authority made the v1.1.0 way (req -x509 with -addext) by OpenSSL 1.1.1f: Basic Constraints twice.
const BROKEN_CA_CRT = `-----BEGIN CERTIFICATE-----
MIIBqjCCAVCgAwIBAgIUPdu39OgZQR33WDwkBPpNlurBzCcwCgYIKoZIzj0EAwIw
GTEXMBUGA1UEAwwOYnJva2VuIHRlc3QgQ0EwIBcNMjYxMjA4MTcxMDUwWhgPMjEy
NjExMTQxNzEwNTBaMBkxFzAVBgNVBAMMDmJyb2tlbiB0ZXN0IENBMFkwEwYHKoZI
zj0CAQYIKoZIzj0DAQcDQgAERUQ3gcJigRgJEWIayx6EIBnRvD+FEdh2kJaNoJtj
4DVonCyMzkIJdWNz480vJukJoVQm8EUuaw8GXG1NQACg06N0MHIwHQYDVR0OBBYE
FDsjCUsmJin7/UlBgeOMLGvLCyh6MB8GA1UdIwQYMBaAFDsjCUsmJin7/UlBgeOM
LGvLCyh6MA8GA1UdEwEB/wQFMAMBAf8wDwYDVR0TAQH/BAUwAwEB/zAOBgNVHQ8B
Af8EBAMCAQYwCgYIKoZIzj0EAwIDSAAwRQIhAP+yIfVzeSpB35j6foSlFciDGprO
VAa6XiIkWWqPkCmZAiBMKJRyaSof51rkAqxalbbjfvdYdnJR9w5P6jqeVzdZZg==
-----END CERTIFICATE-----
`;
const BROKEN_CA_KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgNY4fFw/TsAB+UjOS
UtzyPTje/yG28e7iuM0TP/DmHfmhRANCAARFRDeBwmKBGAkRYhrLHoQgGdG8P4UR
2HaQlo2gm2PgNWicLIzOQgl1Y3PjzS8m6QmhVCbwRS5rDwZcbU1AAKDT
-----END PRIVATE KEY-----
`;
const openssl = (...args) => execFileSync('openssl', args, { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });

describe('install.sh HTTPS certificates', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-tls-install-'));
  const tls = path.join(dir, 'tls');
  const make = (names, env) => installSh(`make_tls "${tls.replace(/\\/g, '/')}" "${names}" ""`, env);
  const read = (f) => fs.readFileSync(path.join(tls, f), 'utf8');
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('makes a certificate authority and a server certificate it signed, for the given addresses', () => {
    assert.equal(make('DNS:localhost,IP:127.0.0.1,IP:10.0.0.5'), 'new');
    const ca = openssl('x509', '-in', path.join(tls, 'ca.crt'), '-noout', '-text');
    assert.match(ca, /CA:TRUE/);
    assert.match(openssl('verify', '-CAfile', path.join(tls, 'ca.crt'), path.join(tls, 'server.crt')), /OK/);
    const server = openssl('x509', '-in', path.join(tls, 'server.crt'), '-noout', '-text');
    assert.match(server, /IP Address:10\.0\.0\.5/);
    assert.match(server, /DNS:localhost/);
    assert.match(server, /TLS Web Server Authentication/);
  });

  it('an update with the same addresses keeps everything', () => {
    const [ca, crt] = [read('ca.crt'), read('server.crt')];
    assert.equal(make('DNS:localhost,IP:127.0.0.1,IP:10.0.0.5'), 'kept');
    assert.equal(read('ca.crt'), ca);
    assert.equal(read('server.crt'), crt);
  });

  it('a new address makes a new server certificate, from the same authority (computers need not trust again)', () => {
    const [ca, crt] = [read('ca.crt'), read('server.crt')];
    assert.equal(make('DNS:localhost,IP:127.0.0.1,IP:10.0.0.9'), 'new');
    assert.equal(read('ca.crt'), ca);
    assert.notEqual(read('server.crt'), crt);
    assert.match(openssl('x509', '-in', path.join(tls, 'server.crt'), '-noout', '-text'), /IP Address:10\.0\.0\.9/);
  });

  it('a certificate ending within 30 days is renewed', () => {
    assert.equal(make('DNS:localhost', { TLS_DAYS: '10' }), 'new');
    assert.equal(make('DNS:localhost'), 'new');
    assert.equal(make('DNS:localhost'), 'kept');
  });

  it('covers the server addresses, its name, name.local and localhost', () => {
    const names = installSh(`hostname() { case "\${1:-}" in -I) echo "192.0.2.10 2001:db8::5 " ;; *) echo srv ;; esac; }\ntls_names`);
    assert.equal(names, 'DNS:localhost,DNS:srv,DNS:srv.local,IP:127.0.0.1,IP:192.0.2.10,IP:2001:db8::5,IP:::1');
  });

  it('the authority has each extension once (OpenSSL 1.1.1 doubled them and then rejected its own authority)', () => {
    const ca = openssl('x509', '-in', path.join(tls, 'ca.crt'), '-noout', '-text');
    assert.equal(ca.match(/Basic Constraints/g).length, 1);
    assert.equal(ca.match(/Key Usage/g).length, 1);
    assert.match(openssl('verify', '-CAfile', path.join(tls, 'ca.crt'), path.join(tls, 'ca.crt')), /OK/);
  });

  it('an authority that does not verify (made by v1.1.0 on OpenSSL 1.1.1) is made again, with a new server certificate', () => {
    fs.writeFileSync(path.join(tls, 'ca.crt'), BROKEN_CA_CRT);
    fs.writeFileSync(path.join(tls, 'ca.key'), BROKEN_CA_KEY);
    assert.equal(make('DNS:localhost'), 'new');
    assert.notEqual(read('ca.crt'), BROKEN_CA_CRT);
    assert.match(openssl('verify', '-CAfile', path.join(tls, 'ca.crt'), path.join(tls, 'server.crt')), /OK/);
    assert.equal(make('DNS:localhost'), 'kept');
  });

  it('set_env replaces a setting or adds it; unset_env removes it', () => {
    const f = path.join(dir, 'tp.env');
    fs.writeFileSync(f, '# c\nTP_PORT=3400\nTP_TLS_CERT=/old\n');
    const p = f.replace(/\\/g, '/');
    installSh(`set_env "${p}" TP_TLS_CERT /etc/tracepoint/tls/server.crt; set_env "${p}" TP_HTTPS 1; unset_env "${p}" TP_PORT`);
    assert.equal(fs.readFileSync(f, 'utf8'), '# c\nTP_TLS_CERT=/etc/tracepoint/tls/server.crt\nTP_HTTPS=1\n');
  });
});

describe('install.sh renew_tls (tools/tls-renew.sh: before each start and every 15 minutes)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-tls-renew-sh-'));
  const tls = path.join(dir, 'tls').replace(/\\/g, '/');
  const env = path.join(dir, 'tracepoint.env').replace(/\\/g, '/');
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  /** renew_tls on a server whose addresses are `ips`. */
  const renew = (ips) => installSh(
    `hostname() { case "\${1:-}" in -I) echo "${ips}" ;; *) echo srv ;; esac; }\nTLS_DIR="${tls}"; ENV_FILE="${env}"; SVC_USER=; renew_tls`);
  const sans = () => openssl('x509', '-in', `${tls}/server.crt`, '-noout', '-ext', 'subjectAltName');

  it('does nothing while HTTPS is off', () => {
    fs.writeFileSync(env, 'TP_HTTPS=0\n');
    installSh(`make_tls "${tls}" "DNS:localhost" ""`);
    assert.equal(renew('10.0.0.5'), '');
  });

  it('the server got a new address: a new certificate for it, from the same authority', () => {
    fs.writeFileSync(env, 'TP_HTTPS=1\n');
    const ca = fs.readFileSync(`${tls}/ca.crt`, 'utf8');
    assert.match(renew('10.0.0.5'), /new HTTPS certificate/);
    assert.match(sans(), /IP Address:10\.0\.0\.5/);
    assert.equal(fs.readFileSync(`${tls}/ca.crt`, 'utf8'), ca);
  });

  it('the same addresses again: nothing to do', () => {
    assert.equal(renew('10.0.0.5'), '');
  });

  it('moved to another network: renewed again', () => {
    assert.match(renew('192.168.1.40'), /new HTTPS certificate/);
    assert.match(sans(), /IP Address:192\.168\.1\.40/);
    assert.doesNotMatch(sans(), /10\.0\.0\.5/);
  });
});
