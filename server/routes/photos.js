// Scan photos (Lixel Studio's perspective/ folder): the master uploads the index (cameras.txt, images.txt,
// map_config.json), then the photos in batches. Masters list and look at them all; a worker only those taken inside
// their own work areas (the photos show the surroundings, which the area view hides).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import { flipPhotoIndex } from '../lib/flipjtsk.js';
import { jpegWidth, parseFisheyeIndex, parsePhotoIndex, photoFileName, photosDir, storedName } from '../lib/photos.js';
import { insidePolygon } from '../lib/areas.js';
import { fail, needMaster, wrap } from '../lib/http.js';

const INDEX = 'index.json';
const INCOMING = '.incoming';
const MAX_INDEX_BYTES = 30 * 1024 * 1024;
const MAX_PHOTO_BYTES = 20 * 1024 * 1024;
const CAM_DIR = /^camera_\d{1,2}$/;
const FILE = /^[A-Za-z0-9._-]{1,120}\.jpg$/;

/**
 * Which photos this user may see in the project: every one for a master; for a worker those whose centre (absolute
 * national-grid x, y, as the area outlines) lies inside one of their work areas there. Returns a test on a photo.
 */
function photoFilter(db, user, projectId) {
  if (user.role === 'master') return () => true;
  const areas = db.prepare('SELECT polygon FROM areas WHERE project_id = ? AND worker_id = ?').all(projectId, user.id)
    .map((a) => JSON.parse(a.polygon));
  return (ph) => areas.some((poly) => insidePolygon(poly, ph.p[0], ph.p[1]));
}

async function readIndex(dir) {
  try { return JSON.parse(await fsp.readFile(path.join(dir, INDEX), 'utf8')); } catch { return null; }
}

/** Index names whose file is in the folder. */
async function presentNames(dir) {
  const have = new Set();
  let cams = [];
  try { cams = await fsp.readdir(dir); } catch { return have; }
  for (const c of cams.filter((n) => CAM_DIR.test(n))) {
    for (const f of await fsp.readdir(path.join(dir, c))) if (FILE.test(f)) have.add(`${c}/${f}`);
  }
  return have;
}

/** Widths read from the photos' headers, kept while the file is unchanged (the summary asks often). */
const widths = new Map();
async function widthOf(file) {
  const st = await fsp.stat(file);
  const key = `${st.mtimeMs}:${st.size}`;
  const hit = widths.get(file);
  if (hit && hit.key === key) return hit.w;
  const fh = await fsp.open(file, 'r');
  try {
    const { buffer, bytesRead } = await fh.read(Buffer.alloc(65536), 0, 65536, 0);
    const w = jpegWidth(buffer.subarray(0, bytesRead));
    widths.set(file, { key, w });
    return w;
  } finally { await fh.close(); }
}

/**
 * Index names whose file is there at full size: a photo narrower than its camera was sent shrunk (earlier uploads
 * made fisheyes 3000 px wide) and counts as missing, so sending the folder again replaces it. A width that cannot
 * be read counts as full.
 */
async function fullNames(dir, index, have) {
  const full = new Set();
  const list = index.photos.filter((p) => have.has(p.name));
  // A few dozen files at a time: one after another took about 0.25 s for 1600 photos, on every summary.
  let next = 0;
  const check = async () => {
    while (next < list.length) {
      const p = list[next++];
      const want = index.cameras?.[p.cam]?.w;
      const w = want ? await widthOf(path.join(dir, p.name)).catch(() => null) : null;
      if (w === null || w >= want) full.add(p.name);
    }
  };
  await Promise.all(Array.from({ length: Math.min(32, list.length) }, check));
  return full;
}

const missingOf = (index, have) => index.photos.filter((p) => !have.has(p.name)).map((p) => photoFileName(p.name));
const r3 = (v) => Math.round(v * 1000) / 1000;
const r8 = (v) => Math.round(v * 1e8) / 1e8;

export function photosRouter({ cfg, db, access }) {
  const r = express.Router();
  const scanOf = (req) => {
    needMaster(req);
    const row = db.prepare('SELECT * FROM scans WHERE id = ? AND deleted_at IS NULL').get(Number(req.params.id));
    if (!row) fail(404, 'No such scan.');
    access.visibleProject(req, row.project_id);
    return row;
  };

  const indexUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_INDEX_BYTES, files: 4, fields: 0 } });
  r.post('/scans/:id/photos/index', (req, res, next) => {
    let row;
    try { row = scanOf(req); } catch (e) { return next(e); }
    indexUpload.fields([{ name: 'cameras', maxCount: 1 }, { name: 'images', maxCount: 1 }, { name: 'map_config', maxCount: 1 }, { name: 'traj', maxCount: 1 }])(req, res, async (err) => {
      try {
        if (err) fail(400, err.code === 'LIMIT_FILE_SIZE' ? 'images.txt is too large.' : err.message);
        const part = (n) => req.files?.[n]?.[0]?.buffer?.toString('utf8') ?? fail(400, `${n} is missing.`);
        let index;
        // The K1's two fisheyes (img_traj.csv: all round) or Lixel Studio's six perspective views (perspective/).
        try {
          index = req.files?.traj ? parseFisheyeIndex(part('traj')) : parsePhotoIndex(part('cameras'), part('images'), part('map_config'));
        } catch (e) { fail(400, e.message); }
        // Photos placed in positive S-JTSK: turned like the scans (every project keeps them negative).
        index = flipPhotoIndex(index) ?? index;
        const dir = photosDir(cfg, row.project_id, row.id);
        await fsp.mkdir(dir, { recursive: true });
        const tmp = path.join(dir, `${INDEX}.${crypto.randomUUID()}.tmp`);
        await fsp.writeFile(tmp, JSON.stringify(index));
        await fsp.rename(tmp, path.join(dir, INDEX));
        // Photos of an index this one replaced (the six perspective views, when the fisheyes come) are of no use.
        const wanted = new Set(index.photos.map((p) => p.name));
        for (const name of await presentNames(dir)) {
          if (!wanted.has(name)) await fsp.rm(path.join(dir, name), { force: true });
        }
        res.json({ count: index.photos.length, missing: missingOf(index, await fullNames(dir, index, await presentNames(dir))) });
      } catch (e) {
        next(e);
      }
    });
  });

  r.post('/scans/:id/photos', (req, res, next) => {
    let row;
    try { row = scanOf(req); } catch (e) { return next(e); }
    const dir = photosDir(cfg, row.project_id, row.id);
    const incoming = path.join(dir, INCOMING, crypto.randomUUID());
    readIndex(dir).then((index) => {
      if (!index) return next(Object.assign(new Error('Upload the photo index first.'), { status: 409 }));
      const wanted = new Set(index.photos.map((p) => p.name));
      const upload = multer({
        storage: multer.diskStorage({
          destination: (rq, file, cb) => fs.mkdir(incoming, { recursive: true }, (e) => cb(e, incoming)),
          filename: (rq, file, cb) => cb(null, photoFileName(storedName(file.originalname))),
        }),
        limits: { fileSize: MAX_PHOTO_BYTES, files: 200, fields: 0 },
        fileFilter: (rq, file, cb) => {
          const name = storedName(file.originalname);
          cb(null, !!name && wanted.has(name));
        },
      });
      upload.array('files')(req, res, async (err) => {
        try {
          if (err) fail(400, err.code === 'LIMIT_FILE_SIZE' ? 'A photo is larger than 20 MB.' : err.message);
          let stored = 0;
          for (const f of req.files || []) {
            const name = storedName(path.basename(f.path));
            await fsp.mkdir(path.join(dir, path.dirname(name)), { recursive: true });
            await fsp.rename(f.path, path.join(dir, name));
            stored++;
          }
          res.json({ stored, missing: missingOf(index, await fullNames(dir, index, await presentNames(dir))) });
        } catch (e) {
          next(e);
        } finally {
          await fsp.rm(incoming, { recursive: true, force: true }).catch(() => {});
        }
      });
    }, next);
  });

  // How many photos each scan has on the server, and how many its index lists (an unfinished upload shows). For the
  // scan list, which only masters have.
  r.get('/projects/:id/photos/summary', wrap(async (req, res) => {
    needMaster(req);
    const p = access.visibleProject(req, req.params.id);
    const rows = db.prepare('SELECT id FROM scans WHERE project_id = ? AND deleted_at IS NULL ORDER BY id').all(p.id);
    const scans = [];
    for (const s of rows) {
      const dir = photosDir(cfg, p.id, s.id);
      const index = await readIndex(dir);
      if (!index) continue;
      const full = await fullNames(dir, index, await presentNames(dir));
      scans.push({ scanId: s.id, count: full.size, expected: index.photos.length });
    }
    res.set('Cache-Control', 'private, no-cache');
    res.json({ scans });
  }));

  // Every scan's photos that are on the server, in project coordinates: all for a master, a worker's own areas' only.
  r.get('/projects/:id/photos', wrap(async (req, res) => {
    const p = access.visibleProject(req, req.params.id);
    const maySee = photoFilter(db, req.user, p.id);
    const rows = db.prepare('SELECT id FROM scans WHERE project_id = ? AND deleted_at IS NULL ORDER BY id').all(p.id);
    const scans = [];
    for (const s of rows) {
      const dir = photosDir(cfg, p.id, s.id);
      const index = await readIndex(dir);
      if (!index) continue;
      const have = await presentNames(dir);
      const photos = index.photos.filter((ph) => have.has(ph.name) && maySee(ph)).map((ph) => ({ name: ph.name, cam: ph.cam, p: ph.p.map(r3), q: ph.q.map(r8) }));
      if (photos.length) scans.push({ scanId: s.id, cameras: index.cameras, photos });
    }
    res.set('Cache-Control', 'private, no-cache');
    res.json({ scans });
  }));
  return r;
}

/** GET /data/photos/:scan/:cam/:file: one photo, to a master, or to a worker when it was taken inside their area. */
export function photoDataRoute({ cfg, db, access }) {
  return wrap(async (req, res) => {
    const { cam, file } = req.params;
    if (!CAM_DIR.test(cam) || !FILE.test(file)) fail(404, 'Not found.');
    const row = db.prepare('SELECT * FROM scans WHERE id = ? AND deleted_at IS NULL').get(Number(req.params.id));
    if (!row) fail(404, 'Not found.');
    access.visibleProject(req, row.project_id);
    const dir = photosDir(cfg, row.project_id, row.id);
    if (req.user.role !== 'master') {
      const ph = (await readIndex(dir))?.photos?.find((x) => x.name === `${cam}/${file}`);
      if (!ph || !photoFilter(db, req.user, row.project_id)(ph)) fail(404, 'Not found.');
    }
    const f = path.join(dir, cam, file);
    if (!fs.existsSync(f)) fail(404, 'Not found.');
    res.set('Cache-Control', 'private, max-age=86400');
    res.sendFile(f, { dotfiles: 'deny' });
  });
}
