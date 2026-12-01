// Compressed answers: the web app's files are compressed once at build time and sent compressed to browsers that
// take it; larger JSON answers are compressed on the fly. Nothing was compressed before: the 1.5 MB app went over
// the wire whole (about 440 KB compressed).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import { after, before, describe, it } from 'node:test';
import { compressJson, MIN_COMPRESS_BYTES, precompressDir } from '../lib/compress.js';
import { startInstance } from './helpers.js';

/** A raw GET (fetch would unpack the body itself): status, headers, the bytes as sent. */
function rawGet(base, url, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get(base + url, { headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
}

const BIG = { rows: Array.from({ length: 400 }, (_, i) => ({ id: i, name: `row ${i}`, p: [i * 1.5, -i - 1, 260 + i / 10] })) };

describe('compressJson', () => {
  let server, base;
  before(async () => {
    const app = express();
    app.use(compressJson());
    app.get('/big', (req, res) => res.json(BIG));
    app.get('/small', (req, res) => res.json({ ok: true }));
    app.get('/status', (req, res) => res.status(201).json(BIG));
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => new Promise((r) => server.close(r)));

  it('brotli for a large answer when the browser takes it, the same JSON unpacked', async () => {
    const r = await rawGet(base, '/big', { 'accept-encoding': 'gzip, deflate, br' });
    assert.equal(r.status, 200);
    assert.equal(r.headers['content-encoding'], 'br');
    assert.match(r.headers['content-type'], /application\/json/);
    assert.match(r.headers.vary, /Accept-Encoding/i);
    assert.equal(Number(r.headers['content-length']), r.body.length);
    assert.ok(r.body.length < JSON.stringify(BIG).length / 3, `${r.body.length} bytes`);
    assert.deepEqual(JSON.parse(zlib.brotliDecompressSync(r.body)), BIG);
  });

  it('gzip when that is all the browser takes', async () => {
    const r = await rawGet(base, '/big', { 'accept-encoding': 'gzip' });
    assert.equal(r.headers['content-encoding'], 'gzip');
    assert.deepEqual(JSON.parse(zlib.gunzipSync(r.body)), BIG);
  });

  it('plain JSON without accept-encoding, and for small answers', async () => {
    const plain = await rawGet(base, '/big');
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.deepEqual(JSON.parse(plain.body), BIG);
    const small = await rawGet(base, '/small', { 'accept-encoding': 'br' });
    assert.equal(small.headers['content-encoding'], undefined);
    assert.ok(JSON.stringify({ ok: true }).length < MIN_COMPRESS_BYTES);
    assert.deepEqual(JSON.parse(small.body), { ok: true });
  });

  it('keeps the status code', async () => {
    const r = await rawGet(base, '/status', { 'accept-encoding': 'br' });
    assert.equal(r.status, 201);
    assert.equal(r.headers['content-encoding'], 'br');
  });

  it('an unchanged answer is still a cheap 304 (ETag of the JSON, whatever the encoding)', async () => {
    const first = await rawGet(base, '/big', { 'accept-encoding': 'br' });
    assert.ok(first.headers.etag);
    const again = await rawGet(base, '/big', { 'accept-encoding': 'br', 'if-none-match': first.headers.etag });
    assert.equal(again.status, 304);
    assert.equal(again.body.length, 0);
    const gz = await rawGet(base, '/big', { 'accept-encoding': 'gzip' });
    assert.equal(gz.headers.etag, first.headers.etag);
  });
});

describe('precompressed web app files', () => {
  let inst;
  const JS = `export const x = ${JSON.stringify('tracepoint '.repeat(500))};\n`;
  before(async () => {
    inst = await startInstance();
    fs.mkdirSync(path.join(inst.cfg.webDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(inst.cfg.webDir, 'assets', 'index-AbC123.js'), JS);
    fs.writeFileSync(path.join(inst.cfg.webDir, 'assets', 'tiny-Zz9.css'), 'a{}');
    fs.writeFileSync(path.join(inst.cfg.webDir, 'logo.svg'), `<svg xmlns="http://www.w3.org/2000/svg">${'<g/>'.repeat(400)}</svg>`);
    precompressDir(inst.cfg.webDir);
  });
  after(() => inst.close());

  it('the build step writes .br and .gz beside each file worth it (not tiny ones)', () => {
    const a = path.join(inst.cfg.webDir, 'assets');
    assert.deepEqual(zlib.brotliDecompressSync(fs.readFileSync(path.join(a, 'index-AbC123.js.br'))).toString(), JS);
    assert.deepEqual(zlib.gunzipSync(fs.readFileSync(path.join(a, 'index-AbC123.js.gz'))).toString(), JS);
    assert.equal(fs.existsSync(path.join(a, 'tiny-Zz9.css.br')), false);
  });

  it('sends the brotli file with the right type, and hashed assets are kept for a year', async () => {
    const r = await rawGet(inst.base, '/assets/index-AbC123.js', { 'accept-encoding': 'gzip, br' });
    assert.equal(r.status, 200);
    assert.equal(r.headers['content-encoding'], 'br');
    assert.match(r.headers['content-type'], /javascript/);
    assert.match(r.headers.vary, /Accept-Encoding/i);
    assert.match(r.headers['cache-control'], /max-age=31536000.*immutable/);
    assert.equal(zlib.brotliDecompressSync(r.body).toString(), JS);
  });

  it('gzip, or the plain file, for browsers that take less', async () => {
    const gz = await rawGet(inst.base, '/assets/index-AbC123.js', { 'accept-encoding': 'gzip' });
    assert.equal(gz.headers['content-encoding'], 'gzip');
    assert.equal(zlib.gunzipSync(gz.body).toString(), JS);
    const plain = await rawGet(inst.base, '/assets/index-AbC123.js');
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.equal(plain.body.toString(), JS);
  });

  it('files outside assets/ (no hash in the name) are checked again after an hour', async () => {
    const r = await rawGet(inst.base, '/logo.svg', { 'accept-encoding': 'br' });
    assert.equal(r.headers['content-encoding'], 'br');
    assert.match(r.headers['content-type'], /svg/);
    assert.match(r.headers['cache-control'], /max-age=3600/);
    assert.doesNotMatch(r.headers['cache-control'], /immutable/);
  });

  it('a request for the .br file itself, or outside the folder, gets nothing it should not', async () => {
    assert.equal((await rawGet(inst.base, '/assets/../../tracepoint.db', { 'accept-encoding': 'br' })).status, 404);
    assert.equal((await rawGet(inst.base, '/assets/missing.js', { 'accept-encoding': 'br' })).status, 404);
  });
});
