# Architecture

How tracepoint is put together. [DECISIONS.md](DECISIONS.md) explains why things are the way they are.

## Overview

```mermaid
flowchart LR
    B[Browser<br/>web app] -- "HTTP /api, /data" --> N[tracepoint<br/>Node.js 24 + Express 5]
    B -- "WebSocket /ws (live)" --> N
    N --- DB[(SQLite<br/>tracepoint.db)]
    N -- "runs, one at a time" --> PC[PotreeConverter 2.1.2]
    PC --> O[(octrees<br/>projects/&lt;id&gt;/scans/&lt;id&gt;/)]
    N -- "range requests, signed-in only" --> O
```

One Node.js process serves everything: the built web app (`dist/`), the API and the point data. There is no Apache: every request for point data must pass the sign-in and access check, and the users
work on the local network, so one process is enough.

## Folders

Every source file starts with a comment that says what it is for; this is the map.

```
server/
  index.js            start-up: config, database, conversion queue, live hub, web server
  app.js              session, users, projects, scans, uploads, point data, the web app; mounts routes/
  lib/                one concern per file:
    config.js           TP_* environment variables          db.js          node:sqlite, numbered migrations
    auth.js             scrypt passwords, sessions, setup code, sign-in throttle
    access.js           who sees which project, area and drawing   http.js   request helpers
    live.js             WebSocket hub (/ws)                 webserver.js   http, or https with TP_TLS_*
    convert.js          conversion queue (PotreeConverter, cleaning, re-encoding), one job at a time
    octree.js, las.js   reading Potree 2 octrees back, writing lossless LAS 1.2
    parallel.js         octree → LAS on several CPU cores (filterworker.js)
    clean.js, deletions.js, denoise.js, noisepreview.js     cleaning: box and polygons, instant deletions, noise
    ground.js, groundgrid.js, classes.js, aiclassify.js     point classes: ground finder, AI classification client
    areas.js            work-area geometry (polygons, overlap, which objects and scans touch an area)
    entities.js         drawn objects, operation log, undo/redo, point numbers per person
    export.js, importdxf.js, importtxt.js, dxflayers.js     DXF and TXT in and out (dxf2000-template.js: generated)
    pointexport.js, pointjobs.js                             point cloud export to LAS / LAZ
    photos.js           scan photos: Lixel Studio's photo index, the K1 fisheye model
    parcels.js          optional cadastre parcels (TP_PARCELS_WFS)
    thumbnail.js        project thumbnails for the start page
    trash.js, restore.js     the bin and putting things back
    compress.js         precompressed web files and compressed answers
    relocate.js, trust.js, processguard.js     moved data folder, Windows certificate trust, stray promise guard
  routes/             /api routers: areas, classify, entities, export, history, import, layers, noise, photos,
                      pointexport, trash
  test/               node --test; each test runs an isolated server on a random port
web/                  the browser app (TypeScript, Vite)
  index.html, login.html
  src/main.ts         entry: who is signed in, then the projects home (home.ts) or a project (workspace.ts)
  src/workspace.ts    menu bar, toolbars, dock layout (docklayout.ts), status bar, live updates
  src/viewer/         the 3D view: pointview.ts (three.js + potree-core), pick.ts, navmath.ts, display.ts,
                      shaderfix.ts (colour modes), clipbox.ts / boxmath.ts, densify*, photo* (scan photos),
                      parcel* (cadastre layer), brotli* (decoding in workers), motionbudget.ts, redraw.ts
  src/cad/            drawing: model.ts, tools.ts (tool state machine), controller.ts (mouse, keys, command line),
                      render.ts, snaps, grips, modify, measure, locks, layer state, AutoCAD colours and linetypes
  src/panels/         dock panels: scans, layers, properties, display, tool settings, areas, controls
  src/areas/          work-area dialogs and screen geometry
  src/history/        object history dialogs
  src/*.ts            dialogs and helpers: users, bin, import/export, classify, noise, polygon cleaning, photos,
                      map window (Google Maps), symbol key, uploads, i18n (texts.ts: English and Slovak), prefs, theme
  src/styles/         base.css (design tokens), app.css, login.css, dockview.css (extracted, see DECISIONS 13)
  test/               node --test on pure modules (TypeScript runs directly in Node 24)
docs/                 this file, DECISIONS, INSTALL, DEVELOPMENT; guide/ (the in-app user guide, sk and en)
tools/
  classify/           the optional AI classification service (Python, own README)
  build-guide.mjs, precompress.mjs, extract-dockview-css.mjs, make-dxf-template.py    build helpers
  reset-password.mjs, create-master.mjs, relocate-data.mjs, tls-renew.sh, las2laz.py  server tools
  installer-ui.sh     how install.sh and get.sh draw: logo, steps, spinner, progress bar, install log
  dev-restart.sh      development only: restart a background instance
install.sh            installs or updates a server (docs/INSTALL.md)
get.sh                one-line install and `tracepoint-update`: fetches a release, runs install.sh
```

## Data

`TP_HOME` (default `./data`) holds everything a server keeps:

```
tracepoint.db           accounts and sessions, projects and members, scans, settings, layers, drawn objects and
                        their operation log, work areas, the bin, pending deletions
projects/<id>/scans/<id>/  metadata.json, hierarchy.bin, octree.bin (PotreeConverter output)
uploads/<uuid>/         uploads waiting for conversion; deleted after a successful conversion
exports/                point cloud exports, kept for a day
trash/                  the bin: deleted projects and scans, octrees replaced by a cleaning, each with a row in
                        trash_items; restorable by masters; removed for good after the retention setting
                        (days, set in the bin window; TP_TRASH_DAYS = 7 for a new installation), checked every 5 min
setup-code.txt          only while no account exists
```

Coordinates are stored as float64. A project's **origin** is set from the first converted scan (its minimum,
rounded down to whole metres) and is the render offset of the 3D scene, so national-grid coordinates such as
S-JTSK keep millimetre precision in 32-bit GPU buffers.

## Accounts and access

- Roles: **master** and **worker**. The installer asks for the first master in the terminal and makes it
  (`tools/create-master.mjs`, `auth.createFirstMaster`). Without a terminal the first master is created in the
  browser with the one-time **setup code** printed at start (and stored in `setup-code.txt` until used). Either
  way nobody else on the network can claim the server first.
- Passwords: scrypt (N = 2^15). Sessions: 32 random bytes in an HttpOnly, SameSite=Lax cookie (`tp_session`); only
  the SHA-256 of the token is stored. Changing a password, the role or deactivating a user ends their sessions and
  closes their live connection.
- Every changing request needs the header `X-TP: 1`. A cross-site form cannot send it, which blocks CSRF.
- Failed sign-ins are throttled per address and user name (10 per 10 minutes).
- Projects: the master sees all. A worker sees the projects the master assigned them to (`project_members`; right-
  click a project on the home page → *Assign users*). Masters read every scan's point data
  (`/data/scans/<id>/<file>`); a worker reads the scans whose extent touches one of their own work areas
  (`access.canReadScan`). An area view hides everything outside the area's plan polygon in the viewer (a permanent
  'keep' deletion, `viewer/deletions.ts planKeep`), so no cloud is cut per area. Whatever a worker draws or reshapes must lie entirely inside the area they work in
  (`access.drawCheck`, `lib/areas.js entityInside`); masters draw anywhere.
- **Settings follow the user** (`user_prefs`, `/api/me/prefs`): panel layout, display settings, theme and language
  are stored on the server, so signing in on another PC brings them along. The browser keeps a copy (the sign-in
  page's theme; a fallback when offline). Settings saved only in a browser before this are moved up once.

## Drawing on the server

- `entities` hold every drawn object with real (float64) coordinates as JSON; `operations` log each create, change
  and delete with the state before and after. Undo/redo take the person's own latest operation in the project and
  refuse when someone else changed the object since (its version moved on).
- Point numbers belong to people: each person gets a block on their first point (1 → 10001…19999, 2 → 20001…),
  numbering restarts per project, the next number is the person's highest live number + 1 (undoing the latest
  point gives its number back; deleting a middle point leaves a gap). A point cannot come back with a number used
  again since.
- A worker sees and changes their own drawing; masters see and change everything. Live messages (`entity`,
  `entity-deleted`, `layer`, `layer-deleted`) go to masters and to the author (personal layers: their owner).

## Scans and conversion

Upload (`POST /api/projects/:id/scans`, multipart, master only): files must end in `.las`/`.laz` and start with
`LASF`. One scan can be several files (tiles of one flight). The scan is stored as `queued` and handed to the
converter, which runs `PotreeConverter <files> -o <scan folder>` one at a time with `LD_LIBRARY_PATH` set to the
converter's folder. Output lines are pushed to the master's browser over the WebSocket (`scan-log`), status changes
as `scan-status`. On success the real extent and point count come from the `position` attribute in
`metadata.json` (Potree 2's `boundingBox` is the cubic octree root), and the upload is deleted. On restart, scans
left `queued` or `converting` are converted again. A failed scan keeps its upload and can be retried.
The scans panel shows the converter's overall percent and stage (counting, distributing, indexing). Uploads run on
in the background once started (`uploads.ts`): they appear in the Project panel with progress, speed and time left,
and a click shows the details (cancel there); leaving the page while one runs asks first. A click on a scan shows
its details: status, stage, points, size, extent and the last converter log lines.

**Cleaning** (`POST /api/projects/:id/clean`, master only, `{ scanIds, mode: keep|remove, box: { center, size,
yaw } }` in real coordinates): each ready scan is queued as a `clean` job. The job reads the scan's octree back
(`lib/octree.js`: every point is stored once, so walking all nodes gives the whole cloud) and writes the
surviving points to a LAS 1.2 file with the octree's own int32 positions, scale and offset (no precision lost),
keeping intensity, returns, classification, GPS time and RGB. Records outside the scan's recorded extent are
dropped (DECISIONS 23). The old octree moves to the trash and PotreeConverter builds the new one from the LAS, with
the usual progress (`[CLEANING n%]` first). A cleaning that would leave no points is refused and the scan stays
as it was (`scan-clean-failed`). 149 M points: about 1 min to read back, 2 min to convert.

## The web app

- **Layout**: [dockview](https://dockview.dev) panels around the 3D view. Panels can be closed and reopened
  (*View → Windows*, ticked when open), resized, moved, tabbed, floated or popped out. The layout is saved with the
  user's settings on the server (see above); *View → Windows → Reset panel layout* restores the default.
- **3D view** (`viewer/pointview.ts`): one three.js scene; [potree-core](https://github.com/tentone/potree-core)
  streams every ready scan of the project into it (4 M point budget, adaptive point size, Eye-Dome Lighting).
  The scene sits relative to the project origin; the camera pose, picks and everything outside this module use
  real coordinates. Octree files are fetched same-origin with the session cookie. Navigation is tracepoint's own
  (`viewer/navmath.ts`, tested): left drag orbits around the point under the cursor, middle drag pans, the wheel
  zooms towards the point under the cursor. Picking runs on the CPU (`viewer/pick.ts`, tested): the points of the
  loaded octree nodes on the cursor ray are projected and the one nearest the camera within 6 px wins (< 2 ms);
  the status bar shows its coordinates. A left double-click flies to the point under the cursor. CAD drawing is
  drawn in a second pass after the clouds (`overlay` scene), because potree-core's Eye-Dome Lighting pass paints
  the clouds over whatever the main scene drew before.
- **Clipping box** (cube button, top right of the view, as in opcviewer): hides everything outside the box, in
  the shader (potree-core clip box) and in picking. Right-drag a side moves it, right-drag a vertical edge rotates,
  Ctrl+right-drag moves the box, Ctrl+left-drag slides it along a side, Ctrl+↑/↓ steps, Ctrl+←/→ rotates (Shift:
  fine). Clicking the button again hides the box but keeps the cut. The master gets *Keep inside* / *Remove
  inside*, which clean the scans for good (see Cleaning).
- **Display panel**: point shape (square, round, paraboloid; round by default), adaptive or fixed size with a size
  slider, point budget 2/4/6/10 M, Eye-Dome Lighting on/off with strength and radius, colour by RGB, height
  (spectral ramp over the project's height range), intensity or classification. A colour mode is offered only when
  a scan has that attribute with varying values (`metadata.json`); a scan without it falls back to RGB. A
  brightness slider (−100…+100 %) lifts or dims colours with a gamma curve, so dark surfaces (valve covers on dark
  asphalt) gain most and bright ones don't burn out. Saved with the user's settings (see above). The scans' RGB is
  passed through as stored sRGB (DECISIONS 25).
- **Live**: one WebSocket per tab, reconnecting with backoff; the status bar shows *Live*/*Offline* and, next to
  it, the tab's traffic to the server (↓/↑ per second over the last 2 s; totals in the tooltip).
- **Layers** panel: the project's layers (master: create, import a DXF's layer table, add a set from the
  layer library, change, delete when unused) and personal layers (anyone; seen by the owner and masters). Current
  layer, on/off and lock are per user (`layers-<projectId>` setting). Colours are AutoCAD colour numbers (or a true
  colour); 7 is white on dark, black on light.
- **Drawing**: point (with a code, numbered from the person's block), line, 3D polyline (closed with `C`), circle.
  Toolbar, *Draw* menu or the command line (PO, L, PL/3P, C, BV, U, REDO; Enter repeats the last tool). With
  *Points at vertices* (Tool settings) a line or polyline gets a point on each vertex; *Points on vertices* (BV) adds
  them to existing linework by clicking it. Objects made together are one undo step (`entities/batch`,
  `operations.group_id`). Clicks take the
  cloud point under the cursor, or snap to a drawn vertex within 8 px. Enter or right click finishes, Backspace
  drops the last vertex, Esc cancels then leaves the tool, Ctrl+Z / Ctrl+Y undo and redo (on the server, per
  user). Lines keep 2 px on screen and are never hidden by points; points show as crosses with "number / code" and
  the height under it, for the 300 nearest to the camera.
- **Export** (*File*): TXT of the points (`number Y X Z code`, Y = −x, X = −y, 3 decimals) and DXF (AutoCAD 2000) of
  everything (scan coordinates unchanged; Windows-1250; personal layers as `<user>_<layer>`, names made valid and
  unique). A worker exports their own drawing. Older DXFs are imported in their code page, newer ones as UTF-8.
- **Bin** (projects home, masters): deleted projects, scans and octrees a cleaning replaced; restore, delete for
  good, empty; retention in days. Bin moves run one at a time. Deleting a project for good takes its other bin items
  along; a project is not deleted while one of its scans converts.
- **Projects home**: right-click a project (or its ⋯ button) for Open, Rename, Assign users and Delete (type the
  name to confirm). Deleted projects go to the bin.
- **Look**: own design tokens (`styles/base.css`), dark by default, light on request; English and Slovak
  (`i18n.ts`, chosen from the browser language, switchable in *View*).
