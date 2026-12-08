// HTTP API, uploads, point data and the web app. createApp() is used by server/index.js and the tests.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import {
  COOKIE, checkNoUser, clearCookie, codesMatch, createSession, createThrottle, deleteSession, deleteUserSessions,
  ensureSetupCode, hashPassword, parseCookies, sessionCookie, sessionUser, validatePassword,
  validateUsername, verifyPassword,
} from './lib/auth.js';
import { compressJson, serveWebApp } from './lib/compress.js';
import { areasTouching, octreeVersion, scanDir } from './lib/convert.js';
import { createGroundGrids } from './lib/groundgrid.js';
import { createParcelStore, parcelRange, parcelsNear, tilesFor } from './lib/parcels.js';
import { validateBox, validatePolygons } from './lib/clean.js';
import { addDeletion, autoApplyDue, autoSetting, forgetScan, markAutoRun, MAX_PENDING, pendingFor, pendingInProject, setAutoSetting, validTime } from './lib/deletions.js';
import { NOISE_LEVELS } from './lib/denoise.js';
import { createAccess } from './lib/access.js';
import { tx } from './lib/db.js';
import { moveToTrash } from './lib/trash.js';
import { trustScript } from './lib/trust.js';
import { areasRouter } from './routes/areas.js';
import { entitiesRouter } from './routes/entities.js';
import { exportRouter } from './routes/export.js';
import { historyRouter } from './routes/history.js';
import { importRouter } from './routes/import.js';
import { layersRouter } from './routes/layers.js';
import { trashRouter } from './routes/trash.js';
import { noiseRouter } from './routes/noise.js';
import { classifyRouter } from './routes/classify.js';
import { pointExportRouter } from './routes/pointexport.js';
import { volumeRouter } from './routes/volume.js';
import { commentsRouter } from './routes/comments.js';
import { photoDataRoute, photosRouter } from './routes/photos.js';
import { createPointExports } from './lib/pointjobs.js';
import { createThumbnails, thumbKey } from './lib/thumbnail.js';
import { fail, HttpError, needMaster, needUser, text, wrap } from './lib/http.js';

const SCAN_KINDS = ['drone', 'slam', 'terrestrial', 'other'];
const OCTREE_FILES = new Set(['metadata.json', 'hierarchy.bin', 'octree.bin']);
const VERSION = /^v\d*$/;


const toUser = (r) => ({
  id: r.id, username: r.username, displayName: r.display_name, role: r.role,
  active: !!r.active, createdAt: r.created_at,
});
const toProject = (r) => ({
  id: r.id, name: r.name, description: r.description, createdAt: r.created_at,
  origin: r.origin_x == null ? null : [r.origin_x, r.origin_y, r.origin_z],
  scanCount: r.scan_count ?? 0, pointCount: r.point_count ?? 0,
  // A versioned address: a new or re-converted scan gives a new picture, the old one stays cached until then.
  thumbnail: (() => { const k = thumbKey(readyScans(r)); return k ? `/api/projects/${r.id}/thumbnail?v=${k}` : null; })(),
  // Scans shown densified (denser display); the viewer offers the tick only when there are some.
  denseScanIds: r.dense_ids ? JSON.parse(r.dense_ids) : [],
});
const readyScans = (r) => (r.ready_scans ? JSON.parse(r.ready_scans) : []);
const toScan = (r) => ({
  id: r.id, projectId: r.project_id, name: r.name, kind: r.kind, status: r.status, error: r.error,
  sourceBytes: r.source_bytes, pointCount: r.point_count,
  min: r.min_x == null ? null : [r.min_x, r.min_y, r.min_z],
  max: r.max_x == null ? null : [r.max_x, r.max_y, r.max_z],
  addedAt: r.added_at, convertedAt: r.converted_at, classifiedAt: r.classified_at ?? null, densify: !!r.densify,
  // The uploaded files (names and sizes only), for the upload dialog's duplicate warning.
  sourceFiles: JSON.parse(r.source_files || '[]').map((f) => ({ name: f.name, bytes: f.bytes })),
  // The version (conversion time) in the path: a re-converted octree is never mixed with a cached old one. Not a
  // query string: potree-core loads Potree 2 data only from an address ending in metadata.json.
  url: r.status === 'ready' ? `/data/scans/${r.id}/${octreeVersion(r.converted_at)}/metadata.json` : null,
});


// Only tracepoint's own scripts run (no inline ones, no eval; WebAssembly for the Brotli decoder), workers also from
// blob: (potree-core's inline workers), styles may be inline (element styles), pictures from blob:/data:, frames only
// Google Maps (the map window), nothing may frame tracepoint.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob: data:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  'frame-src https://www.google.com',
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

export function createApp({ cfg, db, converter, live, pointExports = null, groundGrids = createGroundGrids(), parcels = createParcelStore({ db, wfs: cfg.parcelsWfs }) }) {
  const access = createAccess(db);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  const throttle = createThrottle();
  const thumbnails = createThumbnails();
  const cookieOpts = { days: cfg.sessionDays, secure: cfg.secureCookies };

  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'same-origin');
    res.set('X-Frame-Options', 'DENY');
    res.set('Content-Security-Policy', CSP);
    next();
  });

  // Who is asking (or nobody).
  app.use((req, res, next) => {
    req.token = parseCookies(req.headers.cookie)[COOKIE];
    req.user = sessionUser(db, req.token, { idleDays: cfg.sessionIdleDays });
    next();
  });

  // Changing requests must carry X-TP: 1. A cross-site form cannot set it, so this blocks CSRF.
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    if (req.get('X-TP') !== '1') return res.status(403).json({ error: 'Missing X-TP header.' });
    next();
  });
  app.use(compressJson());
  app.use('/api', express.json({ limit: '1mb' }));


  // ---- session ------------------------------------------------------------------------------
  app.get('/api/session', (req, res) => {
    const setup = db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0;
    // Over HTTPS, give the cookie again marked secure-only: one from before HTTPS was also sent over plain http.
    if (req.user && req.token && req.secure && cookieOpts.secure) res.set('Set-Cookie', sessionCookie(req.token, cookieOpts));
    res.json({ user: req.user, setupNeeded: setup });
  });

  app.post('/api/setup', wrap(async (req, res) => {
    const code = ensureSetupCode(db, cfg.setupCodeFile);
    if (!code) fail(409, 'tracepoint is already set up. Sign in instead.');
    if (throttle.blocked(req.ip)) fail(429, 'Too many attempts. Wait 10 minutes.');
    if (!codesMatch(req.body?.code ?? '', code)) {
      throttle.fail(req.ip);
      fail(403, 'The setup code is not right. It is printed by the installer and in setup-code.txt.');
    }
    const username = text(req.body.username, { field: 'User name', max: 40 });
    const err = validateUsername(username) || validatePassword(req.body.password, username);
    if (err) fail(400, err);
    const displayName = text(req.body.displayName || username, { field: 'Name', max: 80 });
    const hash = await hashPassword(req.body.password);
    const id = tx(db, () => {
      if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n) fail(409, 'tracepoint is already set up.');
      return db.prepare(`INSERT INTO users (username, display_name, role, password_hash) VALUES (?, ?, 'master', ?)`)
        .run(username, displayName, hash).lastInsertRowid;
    });
    fs.rmSync(cfg.setupCodeFile, { force: true });
    res.set('Set-Cookie', sessionCookie(createSession(db, Number(id), cfg.sessionDays), cookieOpts));
    res.status(201).json({ user: { id: Number(id), username, displayName, role: 'master' } });
  }));

  app.post('/api/login', wrap(async (req, res) => {
    const key = `${req.ip}|${String(req.body?.username || '').toLowerCase()}`;
    if (throttle.blocked(key) || throttle.blocked(req.ip)) fail(429, 'Too many failed attempts. Wait 10 minutes.');
    const row = db.prepare('SELECT * FROM users WHERE username = ?').get(String(req.body?.username || ''));
    const password = String(req.body?.password || '');
    if (!(row ? await verifyPassword(password, row.password_hash) : await checkNoUser(password)) || !row.active) {
      throttle.fail(key);
      fail(401, 'User name or password is wrong.');
    }
    throttle.reset(key);
    res.set('Set-Cookie', sessionCookie(createSession(db, row.id, cfg.sessionDays), cookieOpts));
    res.json({ user: { id: row.id, username: row.username, displayName: row.display_name, role: row.role } });
  }));

  app.post('/api/logout', (req, res) => {
    deleteSession(db, req.token);
    res.set('Set-Cookie', clearCookie(cookieOpts));
    res.json({ ok: true });
  });

  app.post('/api/me/password', wrap(async (req, res) => {
    const me = needUser(req);
    const key = `password|${me.id}`;
    if (throttle.blocked(key)) fail(429, 'Too many failed attempts. Wait 10 minutes.');
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(me.id);
    if (!(await verifyPassword(String(req.body?.current || ''), row.password_hash))) {
      throttle.fail(key);
      fail(403, 'The current password is wrong.');
    }
    throttle.reset(key);
    const err = validatePassword(req.body?.password, me.username);
    if (err) fail(400, err);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(req.body.password), me.id);
    deleteUserSessions(db, me.id);
    res.set('Set-Cookie', sessionCookie(createSession(db, me.id, cfg.sessionDays), cookieOpts));
    res.json({ ok: true });
  }));

  // ---- settings that follow the user (layout, display, theme, language) ----------------------
  const PREF_KEY = /^[a-z][a-z0-9.-]{0,39}$/;
  const PREF_MAX = 256 * 1024;
  app.get('/api/me/prefs', wrap((req, res) => {
    const me = needUser(req);
    const out = {};
    // The fixed defaults first (the master's settings when they were taken), the person's own over them.
    const rows = [...db.prepare('SELECT key, value FROM pref_defaults ORDER BY key').all(),
      ...db.prepare('SELECT key, value FROM user_prefs WHERE user_id = ?').all(me.id)];
    for (const r of rows) {
      try { out[r.key] = JSON.parse(r.value); } catch { /* skip a damaged value */ }
    }
    res.json(out);
  }));
  app.put('/api/me/prefs/:key', wrap((req, res) => {
    const me = needUser(req);
    if (!PREF_KEY.test(req.params.key)) fail(400, 'Bad setting name.');
    if (!req.body || !('value' in req.body)) fail(400, 'Send { value }.');
    const value = JSON.stringify(req.body.value);
    if (value.length > PREF_MAX) fail(413, 'The setting is too large.');
    const count = db.prepare('SELECT COUNT(*) AS n FROM user_prefs WHERE user_id = ?').get(me.id).n;
    const exists = db.prepare('SELECT 1 FROM user_prefs WHERE user_id = ? AND key = ?').get(me.id, req.params.key);
    if (!exists && count >= 50) fail(400, 'Too many settings.');
    db.prepare(`INSERT INTO user_prefs (user_id, key, value) VALUES (?, ?, ?)
      ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`)
      .run(me.id, req.params.key, value);
    res.json({ ok: true });
  }));
  app.delete('/api/me/prefs/:key', wrap((req, res) => {
    const me = needUser(req);
    db.prepare('DELETE FROM user_prefs WHERE user_id = ? AND key = ?').run(me.id, req.params.key);
    res.json({ ok: true });
  }));

  // ---- users (master) -----------------------------------------------------------------------
  app.get('/api/users', wrap((req, res) => {
    needMaster(req);
    res.json(db.prepare('SELECT * FROM users ORDER BY role, display_name COLLATE NOCASE').all().map(toUser));
  }));

  app.post('/api/users', wrap(async (req, res) => {
    needMaster(req);
    const username = text(req.body?.username, { field: 'User name', max: 40 });
    const err = validateUsername(username) || validatePassword(req.body?.password, username);
    if (err) fail(400, err);
    const displayName = text(req.body.displayName || username, { field: 'Name', max: 80 });
    const role = req.body.role === 'master' ? 'master' : 'worker';
    const hash = await hashPassword(req.body.password);
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) fail(409, 'That user name is taken.');
    const id = db.prepare('INSERT INTO users (username, display_name, role, password_hash) VALUES (?, ?, ?, ?)')
      .run(username, displayName, role, hash).lastInsertRowid;
    res.status(201).json(toUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)));
  }));

  app.patch('/api/users/:id', wrap(async (req, res) => {
    const me = needMaster(req);
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.id)) || fail(404, 'No such user.');
    const b = req.body || {};
    const next = { display_name: row.display_name, role: row.role, active: row.active };
    if (b.displayName !== undefined) next.display_name = text(b.displayName, { field: 'Name', max: 80 });
    if (b.role !== undefined) next.role = b.role === 'master' ? 'master' : 'worker';
    if (b.active !== undefined) next.active = b.active ? 1 : 0;
    if (row.id === me.id && (next.role !== 'master' || !next.active)) fail(400, 'You cannot demote or deactivate yourself.');
    let hash = null;
    if (b.password !== undefined) {
      const err = validatePassword(b.password, row.username);
      if (err) fail(400, err);
      hash = await hashPassword(b.password);
    }
    tx(db, () => {
      db.prepare('UPDATE users SET display_name = ?, role = ?, active = ? WHERE id = ?')
        .run(next.display_name, next.role, next.active, row.id);
      if (hash) db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, row.id);
      if (b.password !== undefined || !next.active || next.role !== row.role) deleteUserSessions(db, row.id);
    });
    if (b.password !== undefined || !next.active || next.role !== row.role) live?.drop(row.id);
    res.json(toUser(db.prepare('SELECT * FROM users WHERE id = ?').get(row.id)));
  }));

  // ---- projects -----------------------------------------------------------------------------
  const { projectRow, canSeeProject, visibleProject } = access;

  app.get('/api/projects', wrap((req, res) => {
    const user = needUser(req);
    const rows = db.prepare('SELECT id FROM projects WHERE deleted_at IS NULL ORDER BY created_at DESC').all();
    res.json(rows.filter((r) => canSeeProject(user, r.id)).map((r) => {
      const p = toProject(projectRow(r.id));
      // Masters see whether the noise cleaning is due (scans not cleaned since they were uploaded) or running.
      return user.role === 'master' ? { ...p, noise: { notCleaned: notCleaned(r.id), running: converter.runProgress(r.id),
        preview: converter.previewProgress(r.id), auto: projectRow(r.id).auto_denoise ?? null } } : p;
    }));
  }));

  app.post('/api/projects', wrap((req, res) => {
    const me = needMaster(req);
    const name = text(req.body?.name, { field: 'Project name', max: 120 });
    const description = text(req.body?.description, { field: 'Description', max: 2000, required: false });
    const id = db.prepare('INSERT INTO projects (name, description, created_by) VALUES (?, ?, ?)')
      .run(name, description, me.id).lastInsertRowid;
    db.prepare("INSERT INTO layers (project_id, name) VALUES (?, '0')").run(id);
    res.status(201).json(toProject(projectRow(Number(id))));
  }));

  app.get('/api/projects/:id', wrap((req, res) => res.json(toProject(visibleProject(req, req.params.id)))));

  // The start page's picture of the project (everyone who sees the project): its clouds from above.
  app.get('/api/projects/:id/thumbnail', wrap(async (req, res) => {
    const p = visibleProject(req, req.params.id);
    const scans = readyScans(p);
    let file = null;
    try {
      file = await thumbnails.file(path.join(cfg.projectsDir, String(p.id)), thumbKey(scans), scans.map((s) => scanDir(cfg, p.id, s.id)));
    } catch (e) { console.error(`thumbnail of project ${p.id}:`, e.message); }
    if (!file) fail(404, 'Not found.');
    res.set('Cache-Control', 'private, max-age=604800');
    res.type('png').sendFile(file);
  }));

  // Members (master): who may open the project.
  app.get('/api/projects/:id/members', wrap((req, res) => {
    needMaster(req);
    const p = visibleProject(req, req.params.id);
    res.json(db.prepare('SELECT user_id FROM project_members WHERE project_id = ? ORDER BY user_id').all(p.id).map((r) => r.user_id));
  }));
  app.put('/api/projects/:id/members', wrap((req, res) => {
    needMaster(req);
    const p = visibleProject(req, req.params.id);
    const ids = req.body?.userIds;
    if (!Array.isArray(ids) || ids.length > 10000 || !ids.every((v) => Number.isInteger(v))) fail(400, 'Send { userIds: [..] }.');
    const unique = [...new Set(ids)];
    for (const id of unique) if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(id)) fail(400, `No user with id ${id}.`);
    tx(db, () => {
      db.prepare('DELETE FROM project_members WHERE project_id = ?').run(p.id);
      const ins = db.prepare('INSERT INTO project_members (project_id, user_id) VALUES (?, ?)');
      for (const id of unique) ins.run(p.id, id);
    });
    res.json(unique.sort((a, b) => a - b));
  }));

  app.patch('/api/projects/:id', wrap((req, res) => {
    needMaster(req);
    const row = visibleProject(req, req.params.id);
    const name = req.body?.name === undefined ? row.name : text(req.body.name, { field: 'Project name', max: 120 });
    const description = req.body?.description === undefined ? row.description
      : text(req.body.description, { field: 'Description', max: 2000, required: false });
    db.prepare('UPDATE projects SET name = ?, description = ? WHERE id = ?').run(name, description, row.id);
    res.json(toProject(projectRow(row.id)));
  }));

  // Delete = soft delete; the files move to the trash folder, nothing is lost by a wrong click.
  app.delete('/api/projects/:id', wrap(async (req, res) => {
    needMaster(req);
    const row = visibleProject(req, req.params.id);
    if (req.body?.confirmName !== row.name) fail(400, 'Type the project name to confirm.');
    const scans = db.prepare('SELECT id, status FROM scans WHERE project_id = ? AND deleted_at IS NULL').all(row.id);
    if (scans.some((s) => s.status === 'queued' || s.status === 'converting' || converter.isQueued(s.id))) {
      fail(409, 'A scan of this project is being converted. Wait until it has finished.');
    }
    db.prepare(`UPDATE projects SET deleted_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`).run(row.id);
    await moveToTrash(db, cfg, { kind: 'project', projectId: row.id, folder: path.join(cfg.projectsDir, String(row.id)), label: row.name, userId: req.user.id });
    live?.send((u) => u.role === 'master', { type: 'trash-changed' });
    res.json({ ok: true });
  }));

  // ---- scans --------------------------------------------------------------------------------
  const scanRow = (id) => db.prepare('SELECT * FROM scans WHERE id = ? AND deleted_at IS NULL').get(id);
  // Masters read every scan; a worker the scans touching their own areas (access.canReadScan).
  const visibleScan = (req, id) => {
    const row = scanRow(Number(id));
    if (!row) fail(404, 'No such scan.');
    visibleProject(req, row.project_id);
    if (!access.canReadScan(req.user, row)) fail(404, 'No such scan.');
    return row;
  };
  /**
   * The same scan twice in a project is refused: a scan of the same name (any case), or one of the same file (name and
   * size). Deleted scans (and their bin) do not count.
   */
  const refuseDuplicate = (projectId, name, files = [], exceptId = null) => {
    const key = (v) => String(v).trim().toLowerCase();
    for (const r of db.prepare('SELECT id, name, source_files FROM scans WHERE project_id = ? AND deleted_at IS NULL').all(projectId)) {
      if (r.id === exceptId) continue;
      if (key(r.name) === key(name)) fail(409, `A scan named "${r.name}" is already in this project. Delete it first if this one replaces it.`, 'duplicate-scan');
      const theirs = JSON.parse(r.source_files || '[]');
      const same = files.find((f) => theirs.some((x) => x.name === f.name && x.bytes === f.bytes));
      if (same) fail(409, `${same.name} is already in this project (scan "${r.name}"). Delete it first if this one replaces it.`, 'duplicate-scan');
    }
  };
  const scanEvent = (row) => live?.send((u) => u.role === 'master', { type: 'scan', scan: toScan(row) });

  app.get('/api/projects/:id/scans', wrap((req, res) => {
    const p = visibleProject(req, req.params.id);
    // Workers: the scans touching their own areas.
    // Masters also see each scan's background work (normals being added: the scan list shows the progress).
    const background = (s) => (req.user.role === 'master' ? { background: converter.normalsState?.(s.id) ?? null } : {});
    res.json(db.prepare('SELECT * FROM scans WHERE project_id = ? AND deleted_at IS NULL ORDER BY added_at, id')
      .all(p.id).filter((s) => access.canReadScan(req.user, s)).map((s) => ({ ...toScan(s), ...background(s) })));
  }));

  const upload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => {
        req.uploadDir ??= path.join(cfg.uploadsDir, crypto.randomUUID());
        fs.mkdir(req.uploadDir, { recursive: true }, (err) => cb(err, req.uploadDir));
      },
      filename: (req, file, cb) => {
        const base = path.basename(file.originalname).replace(/[^A-Za-z0-9._-]+/g, '_').slice(-120) || 'scan.las';
        cb(null, `${(req.fileIndex = (req.fileIndex ?? 0) + 1)}_${base}`);
      },
    }),
    limits: { fileSize: cfg.maxUploadBytes, files: 200, fields: 20 },
    fileFilter: (req, file, cb) => cb(null, /\.(las|laz)$/i.test(file.originalname)),
  });

  app.post('/api/projects/:id/scans', (req, res, next) => {
    try { needMaster(req); visibleProject(req, req.params.id); } catch (err) { return next(err); }
    upload.array('files')(req, res, async (err) => {
      const cleanup = () => (req.uploadDir ? fsp.rm(req.uploadDir, { recursive: true, force: true }) : null);
      try {
        if (err) fail(400, err.code === 'LIMIT_FILE_SIZE' ? 'A file is larger than the upload limit.' : err.message);
        const files = req.files || [];
        if (!files.length) fail(400, 'Choose one or more .las or .laz files.');
        for (const f of files) {
          const fd = await fsp.open(f.path, 'r');
          const { buffer } = await fd.read(Buffer.alloc(4), 0, 4, 0);
          await fd.close();
          if (buffer.toString('latin1') !== 'LASF') fail(400, `${f.originalname} is not a LAS/LAZ file.`);
        }
        const kind = SCAN_KINDS.includes(req.body.kind) ? req.body.kind : 'other';
        const fallback = files.length === 1 ? files[0].originalname.replace(/\.(las|laz)$/i, '') : `${files.length} files`;
        const name = text(req.body.name || fallback, { field: 'Scan name', max: 120 });
        const source = files.map((f) => ({ name: f.originalname, bytes: f.size, path: f.path }));
        refuseDuplicate(Number(req.params.id), name, source);
        const id = Number(db.prepare(`INSERT INTO scans (project_id, name, kind, status, source_files, source_bytes, added_by)
            VALUES (?, ?, ?, 'queued', ?, ?, ?)`)
          .run(Number(req.params.id), name, kind, JSON.stringify(source),
            source.reduce((a, f) => a + f.bytes, 0), req.user.id).lastInsertRowid);
        const row = scanRow(id);
        scanEvent(row);
        converter.enqueue(id);
        res.status(201).json(toScan(row));
      } catch (e) {
        await cleanup();
        next(e);
      }
    });
  });

  // Workers (scans touching their areas) get the scan without its conversion log.
  app.get('/api/scans/:id', wrap((req, res) => res.json({ ...toScan(visibleScan(req, req.params.id)),
    ...(req.user.role === 'master' ? { log: converter.log(Number(req.params.id)),
      background: converter.normalsState?.(Number(req.params.id)) ?? null } : {}) })));

  // The scan's ground surface for "height above ground" (Display panel): built in the background the first time.
  app.get('/api/scans/:id/ground', wrap((req, res) => {
    const row = visibleScan(req, req.params.id);
    if (row.status !== 'ready') fail(404, 'The scan is not converted yet.');
    const r = groundGrids.get({ id: row.id, dir: scanDir(cfg, row.project_id, row.id), version: octreeVersion(row.converted_at) });
    if (r.status === 'ready') {
      res.set('Cache-Control', 'private, max-age=300');
      return res.type('application/octet-stream').send(r.data);
    }
    res.status(r.status === 'building' ? 202 : 500).json(r.status === 'building' ? { status: 'building' } : { status: 'failed', error: r.error });
  }));

  app.patch('/api/scans/:id', wrap((req, res) => {
    needMaster(req);
    const row = visibleScan(req, req.params.id);
    const name = req.body?.name === undefined ? row.name : text(req.body.name, { field: 'Scan name', max: 120 });
    const kind = req.body?.kind === undefined ? row.kind : (SCAN_KINDS.includes(req.body.kind) ? req.body.kind : fail(400, 'Unknown scan type.'));
    if (name !== row.name) refuseDuplicate(row.project_id, name, [], row.id);
    db.prepare('UPDATE scans SET name = ?, kind = ? WHERE id = ?').run(name, kind, row.id);
    const updated = scanRow(row.id);
    scanEvent(updated);
    res.json(toScan(updated));
  }));

  app.post('/api/scans/:id/retry', wrap((req, res) => {
    needMaster(req);
    const row = visibleScan(req, req.params.id);
    if (row.status !== 'failed') fail(409, 'Only a failed conversion can be retried.');
    db.prepare(`UPDATE scans SET status = 'queued', error = NULL WHERE id = ?`).run(row.id);
    converter.enqueue(row.id);
    res.json(toScan(scanRow(row.id)));
  }));

  // Clean scans with a box or with polygons drawn on the screen (master): keep only what is inside, or remove what
  // is inside. Instant: a pending deletion is stored and every viewer hides those points at once; Apply (below, or
  // automatically) rebuilds each scan once with all its pending deletions, the previous octree going to the bin.
  app.post('/api/projects/:id/clean', wrap((req, res) => {
    needMaster(req);
    const p = visibleProject(req, req.params.id);
    const { mode, scanIds } = req.body || {};
    if (mode !== 'keep' && mode !== 'remove') fail(400, 'mode must be "keep" or "remove".');
    const hasBox = req.body?.box != null, hasPolygons = req.body?.polygons != null;
    if (hasBox === hasPolygons) fail(400, 'Clean with a box or with polygons.');
    let box = null, polygons = null;
    try {
      if (hasBox) box = validateBox(req.body.box); else polygons = validatePolygons(req.body.polygons);
    } catch (e) { fail(400, e.message); }
    if (!Array.isArray(scanIds) || !scanIds.length || scanIds.length > 1000) fail(400, 'Choose the scans to clean.');
    const rows = scanIds.map((id) => db.prepare('SELECT * FROM scans WHERE id = ? AND project_id = ? AND deleted_at IS NULL').get(Number(id), p.id));
    if (rows.some((r) => !r)) fail(400, 'A chosen scan is not in this project.');
    if (rows.some((r) => r.status !== 'ready')) fail(409, 'Every chosen scan must be ready (not converting).');
    const count = db.prepare('SELECT COUNT(*) AS n FROM deletions WHERE project_id = ?').get(p.id).n;
    if (count >= MAX_PENDING) fail(409, `Apply the pending cleaning first (${MAX_PENDING} deletions wait).`);
    // Polygons are relative to the project origin (as the browser's camera is).
    const deletion = addDeletion(db, { projectId: p.id, scanIds: rows.map((r) => r.id), mode, shape: box ? { box } : { polygons }, userId: req.user.id });
    deletionsChanged(p.id);
    res.status(201).json({ deletion });
  }));

  const deletionsChanged = (projectId) => live?.send((u) => canSeeProject(u, projectId), { type: 'deletions', projectId });
  // Cadastre parcels (C-KN) near the project's scans (extent + ?range= metres, 30–500, 100 by default), for
  // orientation; fetched in the background.
  app.get('/api/projects/:id/parcels', wrap((req, res) => {
    const p = visibleProject(req, req.params.id);
    const extents = db.prepare(`SELECT min_x, min_y, max_x, max_y FROM scans
      WHERE project_id = ? AND status = 'ready' AND deleted_at IS NULL AND min_x IS NOT NULL`).all(p.id)
      .map((s) => ({ min: [s.min_x, s.min_y], max: [s.max_x, s.max_y] }));
    const range = parcelRange(req.query.range);
    const r = parcels.get(tilesFor(extents, range));
    if (r.off) return res.json({ status: 'off', parcels: [], pending: 0, error: null });
    res.json({ status: r.pending ? 'loading' : 'ready', parcels: parcelsNear(r.parcels, extents, range), pending: r.pending, error: r.error });
  }));
  app.get('/api/projects/:id/deletions', wrap((req, res) => {
    const p = visibleProject(req, req.params.id);
    res.json({ deletions: pendingInProject(db, p.id) });
  }));
  // Undo one pending deletion (master).
  app.delete('/api/projects/:id/deletions/:did', wrap((req, res) => {
    needMaster(req);
    const p = visibleProject(req, req.params.id);
    const r = db.prepare('DELETE FROM deletions WHERE id = ? AND project_id = ?').run(Number(req.params.did), p.id);
    if (!r.changes) fail(404, 'That deletion is already applied or undone.');
    deletionsChanged(p.id);
    res.status(204).end();
  }));
  /** Queue Apply for every ready scan of the project with pending deletions; returns their ids. */
  const applyProject = (projectId, userId) => {
    const scans = db.prepare(`SELECT DISTINCT s.* FROM scans s JOIN deletion_scans l ON l.scan_id = s.id
        WHERE s.project_id = ? AND s.deleted_at IS NULL AND s.status = 'ready' ORDER BY s.id`).all(projectId);
    const queued = [];
    for (const s of scans) {
      if (converter.isQueued(s.id)) continue;
      converter.enqueueApply(s.id, pendingFor(db, s.id).map((d) => d.id), userId);
      queued.push(s.id);
    }
    return queued;
  };
  app.post('/api/projects/:id/deletions/apply', wrap((req, res) => {
    needMaster(req);
    const p = visibleProject(req, req.params.id);
    res.status(202).json({ scanIds: applyProject(p.id, req.user.id) });
  }));
  // The automatic Apply: on/off and the time of day (server time), set by masters.
  app.get('/api/cleaning/auto', wrap((req, res) => {
    needUser(req);
    const { on, time } = autoSetting(db);
    res.json({ on, time });
  }));
  app.put('/api/cleaning/auto', wrap((req, res) => {
    needMaster(req);
    const { on, time } = req.body ?? {};
    if (typeof on !== 'boolean' || !validTime(time)) fail(400, 'Choose on or off and a time like 02:00.');
    setAutoSetting(db, { on, time });
    res.json({ on, time });
  }));
  // Checked every minute; a run missed while the server was off or the computer asleep happens on the next check.
  const autoTimer = setInterval(() => {
    try {
      if (!autoApplyDue(autoSetting(db))) return;
      markAutoRun(db);
      for (const { id } of db.prepare('SELECT DISTINCT d.project_id AS id FROM deletions d WHERE EXISTS (SELECT 1 FROM projects p WHERE p.id = d.project_id AND p.deleted_at IS NULL)').all()) applyProject(id, null);
    } catch { /* the database is closing (tests) or busy: the next minute tries again */ }
  }, 60_000);
  autoTimer.unref?.();

  // ---- noise cleaning of a whole project (masters, start page) --------------------------------
  const readyScanRows = (projectId) => db.prepare(`SELECT * FROM scans WHERE project_id = ? AND deleted_at IS NULL
      AND status = 'ready' ORDER BY id`).all(projectId);
  const notCleaned = (projectId) => readyScanRows(projectId).filter((s) => !s.denoised_at).length;
  // Noise cleaning of one scan (masters): the old octree goes to the bin, as with the box cleaning.
  app.post('/api/scans/:id/denoise', wrap((req, res) => {
    needMaster(req);
    const row = visibleScan(req, req.params.id);
    const level = req.body?.level;
    if (!Object.hasOwn(NOISE_LEVELS, level)) fail(400, 'Choose the strength: mild, medium or strong.');
    if (row.status !== 'ready' || converter.isQueued(row.id)) fail(409, 'The scan must be ready (not converting).');
    converter.enqueueDenoise(row.id, level, req.user.id);
    res.status(202).json({ scanId: row.id });
  }));

  app.delete('/api/scans/:id', wrap(async (req, res) => {
    needMaster(req);
    const row = visibleScan(req, req.params.id);
    if (row.status === 'converting') fail(409, 'The scan is being converted. Wait until it has finished.');
    db.prepare(`UPDATE scans SET deleted_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`).run(row.id);
    forgetScan(db, row.id);
    await moveToTrash(db, cfg, { kind: 'scan', projectId: row.project_id, scanId: row.id, folder: scanDir(cfg, row.project_id, row.id), label: row.name, userId: req.user.id });
    live?.send((u) => u.role === 'master', { type: 'trash-changed' });
    live?.send((u) => u.role === 'master', { type: 'scan-deleted', scanId: row.id, projectId: row.project_id });
    // The workers of the areas it touched drop it from their view.
    for (const areaId of areasTouching(db, row.project_id, [row.min_x, row.min_y, row.min_z], [row.max_x, row.max_y, row.max_z])) {
      const a = access.areaRow(areaId);
      live?.send((u) => u.role === 'master' || u.id === a?.worker_id, { type: 'area-changed', projectId: row.project_id, areaId });
    }
    res.json({ ok: true });
  }));

  // ---- point data (signed-in users who may see the scan) ------------------------------------
  // With or without the version segment (v<digits>); the files are always the scan's current ones.
  app.get(['/data/scans/:id/:file', '/data/scans/:id/:ver/:file'], wrap((req, res) => {
    if (!OCTREE_FILES.has(req.params.file) || (req.params.ver !== undefined && !VERSION.test(req.params.ver))) fail(404, 'Not found.');
    const row = visibleScan(req, req.params.id);
    if (row.status !== 'ready') fail(404, 'The scan is not converted yet.');
    res.set('Cache-Control', 'private, max-age=300');
    res.sendFile(path.join(scanDir(cfg, row.project_id, row.id), req.params.file), { dotfiles: 'deny' });
  }));

  app.use('/api', trashRouter({ cfg, db, converter, live }));
  app.use('/api', noiseRouter({ cfg, db, converter, live, access, scanEvent }));
  app.use('/api', classifyRouter({ cfg, db, converter, access }));
  app.use('/api', photosRouter({ cfg, db, access }));
  app.get('/data/photos/:id/:cam/:file', photoDataRoute({ cfg, db, access }));
  app.use('/api', pointExportRouter({ cfg, db, access, exports: pointExports ?? createPointExports({ cfg }) }));
  app.use('/api', volumeRouter({ cfg, db, live, access }));
  app.use('/api', commentsRouter({ db, live, access }));
  app.use('/api', layersRouter({ cfg, db, live, access }));
  app.use('/api', entitiesRouter({ db, live, access }));
  app.use('/api', historyRouter({ db, live, access }));
  app.use('/api', areasRouter({ db, live, access }));
  app.use('/api', exportRouter({ db, access }));
  app.use('/api', importRouter({ db, live, access }));

  // ---- web app ------------------------------------------------------------------------------
  app.use('/api', (req, res) => res.status(404).json({ error: 'Unknown API address.' }));
  app.get('/login', (req, res) => res.sendFile(path.join(cfg.webDir, 'login.html')));
  // The user guide (built from docs/guide/ by tools/build-guide.mjs): open to anyone (no project data in it), so it
  // can be kept open in its own tab. Slovak at /navod, English at /guide.
  app.get('/navod', (req, res) => res.sendFile(path.join(cfg.webDir, 'guide-sk.html')));
  app.get('/guide', (req, res) => res.sendFile(path.join(cfg.webDir, 'guide-en.html')));
  // Trusting the server's own certificate authority (install.sh, HTTPS), also over plain http before it is trusted.
  app.get('/trust/ping', (req, res) => res.status(204).end());
  app.get(['/trust/tracepoint-ca.crt', '/trust/trust-tracepoint.cmd'], (req, res) => {
    let ca;
    try { ca = cfg.tls?.ca ? fs.readFileSync(cfg.tls.ca, 'utf8') : null; } catch { ca = null; }
    if (!ca) return res.status(404).end(); // plain http installation: nothing to trust
    res.set('Cache-Control', 'no-store');
    if (req.path.endsWith('.crt')) return res.attachment('tracepoint-ca.crt').type('application/x-x509-ca-cert').send(ca);
    res.attachment('trust-tracepoint.cmd').type('application/octet-stream').send(trustScript(ca));
  });
  app.get(['/', '/project/:id', '/project/:id/areas'], (req, res) => {
    if (!req.user) return res.redirect('/login');
    res.sendFile(path.join(cfg.webDir, 'index.html'));
  });
  app.use(serveWebApp(cfg.webDir));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error(err);
    if (res.headersSent) return res.end();
    const message = status >= 500 && !(err instanceof HttpError) ? 'Something went wrong on the server.' : err.message;
    if (req.path.startsWith('/api') || req.path.startsWith('/data')) res.status(status).json({ error: message, ...(err.code && err instanceof HttpError ? { code: err.code } : {}) });
    else res.status(status).type('text').send(message);
  });

  return app;
}
