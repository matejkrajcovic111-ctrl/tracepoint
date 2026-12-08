// SQLite through Node's built-in node:sqlite (no native add-on to compile).
// Schema changes are numbered migrations; PRAGMA user_version records the last one applied.
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS = [
  // 1: accounts, sessions, projects, scans
  `
  CREATE TABLE users (
    id            INTEGER PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name  TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('master', 'worker')),
    password_hash TEXT NOT NULL,
    active        INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE TABLE projects (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    origin_x    REAL, origin_y REAL, origin_z REAL,
    created_by  INTEGER REFERENCES users(id),
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    deleted_at  TEXT
  );
  CREATE TABLE scans (
    id           INTEGER PRIMARY KEY,
    project_id   INTEGER NOT NULL REFERENCES projects(id),
    name         TEXT NOT NULL,
    kind         TEXT NOT NULL CHECK (kind IN ('drone', 'slam', 'terrestrial', 'other')),
    status       TEXT NOT NULL CHECK (status IN ('queued', 'converting', 'ready', 'failed')),
    error        TEXT,
    source_files TEXT NOT NULL,           -- JSON: [{name, bytes, path}]
    source_bytes INTEGER NOT NULL DEFAULT 0,
    point_count  INTEGER,
    min_x REAL, min_y REAL, min_z REAL, max_x REAL, max_y REAL, max_z REAL,
    added_by     INTEGER REFERENCES users(id),
    added_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    converted_at TEXT,
    deleted_at   TEXT
  );
  CREATE INDEX scans_project ON scans(project_id);
  `,
  // 2: per-user settings that follow the account to any PC; project members
  `
  CREATE TABLE user_prefs (
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key        TEXT NOT NULL,
    value      TEXT NOT NULL,              -- JSON
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    PRIMARY KEY (user_id, key)
  );
  CREATE TABLE project_members (
    project_id INTEGER NOT NULL REFERENCES projects(id),
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    added_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    PRIMARY KEY (project_id, user_id)
  );
  CREATE INDEX project_members_user ON project_members(user_id);
  `,
  // 3: bin, layers, layer library, drawing
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE trash_items (
    id         INTEGER PRIMARY KEY,
    kind       TEXT NOT NULL CHECK (kind IN ('project', 'scan', 'scan-before-clean')),
    project_id INTEGER NOT NULL REFERENCES projects(id),
    scan_id    INTEGER REFERENCES scans(id),
    folder     TEXT NOT NULL,            -- name inside the trash folder
    bytes      INTEGER NOT NULL DEFAULT 0,
    label      TEXT NOT NULL,
    deleted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    deleted_at TEXT NOT NULL             -- ISO time with milliseconds
  );
  CREATE TABLE layers (
    id          INTEGER PRIMARY KEY,
    project_id  INTEGER NOT NULL REFERENCES projects(id),
    owner_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,  -- NULL = the project's default layer
    name        TEXT NOT NULL,
    color       INTEGER NOT NULL DEFAULT 7,   -- AutoCAD colour index 1-255
    true_color  INTEGER,                      -- 0xRRGGBB, wins over color when set
    linetype    TEXT NOT NULL DEFAULT 'CONTINUOUS',
    lineweight  INTEGER NOT NULL DEFAULT -3,  -- hundredths of a millimetre; -3 = default
    description TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
  CREATE UNIQUE INDEX layers_name ON layers(project_id, COALESCE(owner_id, 0), name COLLATE NOCASE);
  INSERT INTO layers (project_id, name) SELECT id, '0' FROM projects;
  CREATE TABLE layer_sets (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    source_name TEXT NOT NULL DEFAULT '',
    layers      TEXT NOT NULL,              -- JSON
    created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
  CREATE TABLE entities (
    id         INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    layer_id   INTEGER NOT NULL REFERENCES layers(id),
    author_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
    type       TEXT NOT NULL CHECK (type IN ('point', 'line', 'polyline', 'circle')),
    geometry   TEXT NOT NULL,               -- JSON, real coordinates (float64)
    props      TEXT NOT NULL DEFAULT '{}',  -- JSON
    version    INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    deleted_at TEXT
  );
  CREATE INDEX entities_project ON entities(project_id);
  CREATE INDEX entities_layer ON entities(layer_id);
  CREATE TABLE operations (
    id         INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    entity_id  INTEGER NOT NULL REFERENCES entities(id),
    kind       TEXT NOT NULL CHECK (kind IN ('create', 'update', 'delete')),
    before     TEXT,                        -- JSON snapshot or NULL
    after      TEXT,                        -- JSON snapshot or NULL
    at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    undone     INTEGER NOT NULL DEFAULT 0,
    entity_version INTEGER NOT NULL,         -- the entity's version right after this operation (or its undo/redo)
    before_version INTEGER                   -- the version just before it (or its latest undo/redo); NULL for a create
  );
  CREATE INDEX operations_user ON operations(project_id, user_id, id);
  -- Each person numbers points in their own block: block 1 → 10001…19999, block 2 → 20001… (decision 30).
  ALTER TABLE users ADD COLUMN point_block INTEGER;
  CREATE UNIQUE INDEX users_point_block ON users(point_block) WHERE point_block IS NOT NULL;
  `,
  // 4: objects made together (a polyline with points at its vertices) are undone as one step
  `
  ALTER TABLE operations ADD COLUMN group_id INTEGER;
  CREATE INDEX operations_group ON operations(group_id) WHERE group_id IS NOT NULL;
  `,
  // 5: work areas; objects remember the area they were drawn in (NULL = whole project)
  `
  CREATE TABLE areas (
    id            INTEGER PRIMARY KEY,
    project_id    INTEGER NOT NULL REFERENCES projects(id),
    name          TEXT NOT NULL,
    polygon       TEXT NOT NULL,             -- JSON [[x, y], …], real coordinates
    color         TEXT NOT NULL,             -- #rrggbb
    worker_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
    status        TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'building', 'ready', 'failed')),
    error         TEXT,
    needs_rebuild INTEGER NOT NULL DEFAULT 0,
    point_count   INTEGER,
    min_z REAL, max_z REAL,
    built_at      TEXT,
    created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
  CREATE INDEX areas_project ON areas(project_id);
  ALTER TABLE entities ADD COLUMN area_id INTEGER REFERENCES areas(id) ON DELETE SET NULL;
  `,
  // 6: default settings for every account (point size, display, CAD settings …): the master's settings at the time,
  // taken once; later changes by anyone, the master included, are only their own. The panel layout and per-project
  // state stay personal.
  `
  CREATE TABLE pref_defaults (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
  INSERT INTO pref_defaults (key, value, updated_at)
    SELECT p.key, p.value, p.updated_at FROM user_prefs p JOIN users u ON u.id = p.user_id
    WHERE u.role = 'master' AND p.key NOT IN ('layout', 'cad-code', 'show-areas') AND p.key NOT LIKE 'layers-%' AND p.key NOT LIKE 'areas-%'
      AND p.updated_at = (SELECT MAX(q.updated_at) FROM user_prefs q JOIN users v ON v.id = q.user_id WHERE v.role = 'master' AND q.key = p.key)
    GROUP BY p.key;
  `,
  // 7: which side boxes are hidden or collapsed at the edge belongs with the personal panel layout, not the defaults
  `
  DELETE FROM pref_defaults WHERE key IN ('collapsed-edges', 'hidden-boxes', 'hidden-panels');
  `,
  // 8: an object's history and last change (who drew what, and when) are read by object
  `
  CREATE INDEX operations_entity ON operations(entity_id, id);
  `,
  // 9: noise cleaning per scan: the strength and time of the last one (null: not cleaned since it was uploaded)
  `
  ALTER TABLE scans ADD COLUMN denoise_level TEXT;
  ALTER TABLE scans ADD COLUMN denoised_at TEXT;
  `,
  // 10: undoing a noise cleaning (the bin item with the octree from before it), and cleaning new uploads automatically
  // with a chosen strength (NULL: off)
  `
  ALTER TABLE scans ADD COLUMN denoise_trash_id INTEGER;
  ALTER TABLE projects ADD COLUMN auto_denoise TEXT;
  -- Scans cleaned before this: their latest earlier octree in the bin is the one from before the noise cleaning.
  UPDATE scans SET denoise_trash_id = (SELECT t.id FROM trash_items t WHERE t.kind = 'scan-before-clean'
    AND t.scan_id = scans.id ORDER BY t.id DESC LIMIT 1) WHERE denoised_at IS NOT NULL;
  `,
  // 11: scans shown densified (denser display, filler points made in the browser), chosen by a master
  `
  ALTER TABLE scans ADD COLUMN densify INTEGER NOT NULL DEFAULT 0;
  `,
  // 12: classification (method that last classified the scan, when)
  `
  ALTER TABLE scans ADD COLUMN classify_method TEXT;
  ALTER TABLE scans ADD COLUMN classified_at TEXT;
  `,
  // 13: instant cleaning: pending deletions (polygons or a box, 'remove' or 'keep') and the scans each one names
  `
  CREATE TABLE deletions (
    id         INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    mode       TEXT NOT NULL CHECK (mode IN ('remove', 'keep')),
    shape      TEXT NOT NULL,
    user_id    INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
  CREATE TABLE deletion_scans (
    deletion_id INTEGER NOT NULL REFERENCES deletions(id) ON DELETE CASCADE,
    scan_id     INTEGER NOT NULL REFERENCES scans(id),
    PRIMARY KEY (deletion_id, scan_id)
  );
  CREATE INDEX deletion_scans_scan ON deletion_scans(scan_id);
  `,
  // 14: cadastre parcels (C-KN) around the clouds: 250 m tiles of the cadastre's WFS, shared by all projects
  `
  CREATE TABLE parcel_tiles (
    key        TEXT PRIMARY KEY,
    fetched_at INTEGER NOT NULL,
    data       TEXT NOT NULL
  );
  `,
  // 15: each new object clears its author's redo list; this finds those few rows without reading the whole history
  `
  CREATE INDEX operations_redo ON operations(project_id, user_id) WHERE undone = 1;
  `,
  // 16: sessions end when unused for TP_SESSION_IDLE_DAYS (null: not used since created)
  `
  ALTER TABLE sessions ADD COLUMN last_used_at INTEGER;
  `,
  // 17: work areas have no cut cloud any more (the viewer hides the outside): every area is ready at once
  `
  UPDATE areas SET status = 'ready', needs_rebuild = 0, error = NULL;
  `,
  // 18: comments and tasks pinned at a point in 3D (a task can be assigned and ticked done)
  `
  CREATE TABLE comments (
    id          INTEGER PRIMARY KEY,
    project_id  INTEGER NOT NULL REFERENCES projects(id),
    x REAL NOT NULL, y REAL NOT NULL, z REAL NOT NULL,
    text        TEXT NOT NULL,
    author_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
    task        INTEGER NOT NULL DEFAULT 0,
    assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    done_at     TEXT,
    done_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    deleted_at  TEXT
  );
  CREATE INDEX comments_project ON comments(project_id);
  `,
];

/** Settings a master's choice sets for everyone (not the panel layout, the point code or per-project state). */

/** Most SQL is the same few hundred texts: compiling each once (node:sqlite has no cache) saves a lot per request. */
const STATEMENT_CACHE = 1000;

export function openDb(file) {
  const db = new DatabaseSync(file);
  const prepare = db.prepare.bind(db);
  const cache = new Map();
  db.prepare = (sql) => {
    let st = cache.get(sql);
    if (!st) {
      if (cache.size >= STATEMENT_CACHE) cache.clear(); // SQL built from data (lists of ids) must not grow it for ever
      st = prepare(sql);
      cache.set(sql, st);
    }
    return st;
  };
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

export function migrate(db) {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw new Error(`database migration ${v + 1} failed: ${err.message}`);
    }
  }
}

/** Run fn inside a transaction; rolls back if it throws. */
export function tx(db, fn) {
  // Inside a running transaction (an import creating layers and objects together): part of it.
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
