// Compressed answers. The web app's files are compressed once when it is built (precompressDir: .br and .gz beside
// each file) and sent that way to browsers that take it; larger JSON answers are compressed on the fly. Nothing was
// compressed before: the 1.5 MB app went over the wire whole (about 440 KB with brotli), the photo list 235 KB.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import express from 'express';

/** Smaller JSON answers go as they are: compressing them saves nothing worth the time. */
export const MIN_COMPRESS_BYTES = 4096;
/** Hashed build files (vite names them by content) never change: browsers may keep them a year. */
const ASSETS_DIR = 'assets';
const PRECOMPRESS = new Set(['.js', '.css', '.html', '.svg', '.wasm', '.json', '.txt']);

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

/** The encodings the request takes (Accept-Encoding; q=0 refuses one). */
function accepted(req) {
  const out = new Set();
  for (const part of String(req.headers['accept-encoding'] || '').split(',')) {
    const [name, ...params] = part.trim().toLowerCase().split(';');
    const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    if (name && !(q && Number(q.slice(2)) === 0)) out.add(name);
  }
  return out;
}

/** Middleware: res.json compresses answers of MIN_COMPRESS_BYTES and more (brotli, else gzip). */
export function compressJson() {
  return (req, res, next) => {
    const takes = accepted(req);
    const enc = takes.has('br') ? 'br' : takes.has('gzip') ? 'gzip' : null;
    if (!enc) return next();
    const plain = res.json.bind(res);
    res.json = (obj) => {
      const body = Buffer.from(JSON.stringify(obj) ?? 'null');
      if (body.length < MIN_COMPRESS_BYTES || res.headersSent) return plain(obj);
      res.vary('Accept-Encoding');
      // The same ETag as an uncompressed answer would carry, so revalidation still ends in a cheap 304.
      const etag = req.app.get('etag fn');
      if (etag && !res.get('ETag') && (req.method === 'GET' || req.method === 'HEAD')) res.set('ETag', etag(body));
      if (req.fresh) { res.status(304).end(); return res; }
      const packed = enc === 'br'
        ? brotli(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length } })
        : gzip(body, { level: 6 });
      packed.then((buf) => {
        if (res.headersSent) return;
        res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': enc, 'Content-Length': String(buf.length) });
        res.end(req.method === 'HEAD' ? undefined : buf);
      }, () => { if (!res.headersSent) plain(obj); });
      return res;
    };
    next();
  };
}

/** Middleware: the built web app from dir, its precompressed copy when the browser takes one. */
export function serveWebApp(dir) {
  const root = path.resolve(dir);
  const hashed = (file) => path.relative(root, file).split(path.sep)[0] === ASSETS_DIR;
  const cacheFor = (file) => (hashed(file) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
  const plain = express.static(root, { index: false, setHeaders: (res, file) => res.set('Cache-Control', cacheFor(file)) });
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const takes = accepted(req);
    let file;
    try { file = path.join(root, decodeURIComponent(req.path)); } catch { return next(); }
    if (!file.startsWith(root + path.sep) || file.includes('\0')) return plain(req, res, next);
    const choices = [['br', '.br'], ['gzip', '.gz']].filter(([enc]) => takes.has(enc));
    const tryNext = (i) => {
      if (i >= choices.length) return plain(req, res, next);
      const [enc, ext] = choices[i];
      fs.stat(file + ext, (err, st) => {
        if (err || !st.isFile()) return tryNext(i + 1);
        res.vary('Accept-Encoding');
        res.set({ 'Content-Encoding': enc, 'Cache-Control': cacheFor(file) });
        res.type(path.extname(file));
        res.sendFile(file + ext, { dotfiles: 'deny' }, (e) => { if (e && !res.headersSent) next(e); });
      });
    };
    tryNext(0);
  };
}

/** The build step: .br (best brotli) and .gz beside every web file of 1 KB and more under dir. */
export function precompressDir(dir) {
  let n = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath ?? entry.path, entry.name);
    if (!PRECOMPRESS.has(path.extname(file))) continue;
    const data = fs.readFileSync(file);
    if (data.length < 1024) continue;
    fs.writeFileSync(`${file}.br`, zlib.brotliCompressSync(data, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length },
    }));
    fs.writeFileSync(`${file}.gz`, zlib.gzipSync(data, { level: 9 }));
    n++;
  }
  return n;
}
