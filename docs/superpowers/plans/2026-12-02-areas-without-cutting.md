# Work Areas Without Cutting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Work areas are ready the moment they are saved. Workers see the project scans with everything outside
their area hidden in the viewer, and masters draw areas with a polygon-cleaning-style lasso that snaps exactly to
existing areas.

**Architecture:** An area becomes a permanent `keep` deletion whose "camera" is a top-down plan matrix. The existing
shader, `deletionKeeps` and picking then hide and skip everything outside it with no new GPU code. The server stops
cutting area clouds and lets workers read the scans touching their areas. The CAD `area` tool is replaced by a lasso
(like polycleanui.ts) with screen-space snapping to the outlines of the other areas.

**Tech Stack:** Node 24 + Express + node:sqlite (server/), TypeScript + three.js + Potree (web/), `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-02-areas-without-cutting-design.md`

## Global Constraints

- Coordinates are national-grid float64 on the server. The viewer works relative to the project origin.
- New areas: at most 200 corners (shader row limit, `DELETION_TEXELS`). Message: `An area can have at most 200 corners.`
- Workers may receive whole scans touching their areas. Drawing rules (`canChangeEntity`, `visibleEntities`,
  `entityAudience`) do not change.
- No passwords, host names or personal paths in the repo. No Claude credit lines in commits (owner's rule for
  tracepoint).
- Every user-visible text goes through `web/src/texts.ts` in both `en` and `sk`.
- Run `npm test` and `npm run typecheck` before every commit. Never loosen a check to get green.

## Review Focus

1. **A worker whose area touches no scan** sees an empty view with a message, not an error or an endless spinner
   (Task 4 test: scan list for that worker is `[]`).
2. **A scan added, deleted or Applied while a worker has the area open** shows up, disappears or reloads in that
   worker's view without a page reload (Task 3 test: worker receives `area-changed`).
3. **Snapping in a steep oblique view**, and to an outline partly behind the camera: corners behind the camera are
   never snapped to, and nothing throws (Task 2 test with a `null` screen point).
4. **Shared border:** a new area snapped onto an existing edge passes the server's overlap check (Task 2 test: an
   edge snap lies on the segment in plan, within 1e-9).
5. **Pending cleaning plus the area filter together:** points removed by a pending deletion stay hidden inside the
   area, and outside points stay hidden after the pending list refreshes (Task 1 test).

---

### Task 1: The area filter in the viewer

**Files:**
- Modify: `web/src/viewer/deletions.ts` (add `planKeep`)
- Modify: `web/src/viewer/pointview.ts:725-775` (area filter kept apart from pending deletions)
- Test: `web/test/deletions.test.ts`

**Interfaces:**
- Produces: `planKeep(polygon: [number, number][], origin: V3): Deletion`. This is a `keep` deletion with
  `shape: { polygons: [{ m: PLAN_M, poly: corners relative to origin }] }`, where `PLAN_M` is column-major
  `[1,0,0,0, 0,1,0,0, 0,0,0,0, 0,0,0,1]` (x' = rx, y' = ry, w = 1), and `id: -1`.
- Produces: `PointView.setAreaFilter(polygon: [number, number][] | null): void`. Every scan's deletion list becomes
  `[...pending, planKeep(polygon)]`, used both by `applyDeletions` and by `deletionKeepsFor`. `setDeletions` keeps it.

- [ ] **Step 1: Write the failing tests** in `web/test/deletions.test.ts`:

```ts
it('an area filter keeps exactly the points inside the plan polygon, at any height', () => {
  const o: V3 = [-487000, -1212000, 200];
  const sq: [number, number][] = [[-487010, -1212010], [-487000, -1212010], [-487000, -1212000], [-487010, -1212000]];
  const keeps = deletionKeeps([planKeep(sq, o)], o);
  assert.equal(keeps(-487005, -1212005, 150), true);
  assert.equal(keeps(-487005, -1212005, 900), true);
  assert.equal(keeps(-486999, -1212005, 250), false);
  assert.equal(keeps(-487005, -1211990, 250), false);
});
it('an area filter and a pending removal both hide', () => {
  const o: V3 = [0, 0, 0];
  const area = planKeep([[0, 0], [10, 0], [10, 10], [0, 10]], o);
  const box: Deletion = { id: 1, mode: 'remove', shape: { box: { center: [5, 5, 0], size: [2, 2, 2], yaw: 0 } } };
  const keeps = deletionKeeps([box, area], o);
  assert.equal(keeps(5, 5, 0), false);   // removed by the pending box
  assert.equal(keeps(2, 2, 0), true);    // inside the area, outside the box
  assert.equal(keeps(20, 2, 0), false);  // outside the area
});
it('the area filter encodes to one shader row with its corners', () => {
  const e = encodeDeletions([planKeep([[0, 0], [10, 0], [10, 10]], [0, 0, 0])], [0, 0, 0]);
  assert.equal(e.rows, 1);
  assert.equal(e.data[2], 3); // corner count
  assert.equal(e.data[3], 1); // keep
});
```

- [ ] **Step 2: Run** `node --test web/test/deletions.test.ts`. Expected: FAIL, `planKeep` is not exported.
- [ ] **Step 3: Implement `planKeep`** in deletions.ts and `setAreaFilter` in pointview.ts. Store the area deletion
  in a private field. Add a private `deletionsOf(scanId): Deletion[]` used by `applyDeletions` and
  `deletionKeepsFor`, so both see pending + area. Call `invalidate()` and re-apply to every cloud on change. Clouds
  added later (`addScan` already calls `applyDeletions`) get it too.
- [ ] **Step 4: Run** `node --test web/test/deletions.test.ts` and `npm run typecheck`. Expected: PASS, no errors.
- [ ] **Step 5: Commit** `git commit -m "Viewer: work-area filter as a plan-polygon keep deletion"`

### Task 2: Snapping to area outlines (pure function)

**Files:**
- Create: `web/src/areas/snap.ts` (import-free)
- Test: `web/test/areasnap.test.ts`

**Interfaces:**
- Produces: `type ScreenPt = { x: number; y: number }`,
  `interface Outline { plan: [number, number][]; screen: (ScreenPt | null)[] }` (same length; `null` = behind the camera),
  `snapToAreas(cursor: ScreenPt, outlines: Outline[], radiusPx = 10): { p: [number, number]; kind: 'corner' | 'edge'; px: ScreenPt } | null`.
  A corner within the radius wins over any edge. Among edges, the nearest in screen space wins, and the plan point is
  the plan edge interpolated at the screen parameter t (so it lies exactly on the plan edge). Edges with a `null` end
  are skipped.

- [ ] **Step 1: Write the failing tests** in `web/test/areasnap.test.ts`:

```ts
const o: Outline = { plan: [[100, 200], [110, 200], [110, 210]], screen: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] };
it('snaps to a corner within 10 px, giving its exact plan coordinates', () => {
  assert.deepEqual(snapToAreas({ x: 96, y: 4 }, [o]), { p: [110, 200], kind: 'corner', px: { x: 100, y: 0 } });
});
it('a corner beats a nearer edge', () => {
  assert.equal(snapToAreas({ x: 92, y: 1 }, [o])?.kind, 'corner');
});
it('snaps to an edge: the point lies on the plan edge', () => {
  const s = snapToAreas({ x: 50, y: 6 }, [o])!;
  assert.equal(s.kind, 'edge');
  assert.ok(Math.abs(s.p[1] - 200) < 1e-9 && Math.abs(s.p[0] - 105) < 1e-9);
});
it('nothing beyond 10 px; corners behind the camera are skipped', () => {
  assert.equal(snapToAreas({ x: 50, y: 40 }, [o]), null);
  const behind: Outline = { plan: o.plan, screen: [null, { x: 100, y: 0 }, { x: 100, y: 100 }] };
  assert.equal(snapToAreas({ x: 2, y: 2 }, [behind]), null);
});
```

- [ ] **Step 2: Run** `node --test web/test/areasnap.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `snapToAreas`** in `web/src/areas/snap.ts`.
- [ ] **Step 4: Run** it again. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Area outlines: exact corner and edge snapping in screen space"`

### Task 3: Server: no cutting, workers read the scans touching their areas

**Files:**
- Modify: `server/lib/db.js` (migration 17), `server/lib/areas.js` (`validatePolygon(input, { maxCorners })`),
  `server/routes/areas.js`, `server/lib/convert.js` (remove `buildArea`, area queue, `areaProgress`, area re-encode,
  area dirs in `repairReencodes`; replace `markAreasStale` with `areasTouching(db, projectId, min, max): number[]`),
  `server/app.js` (`visibleScan`, `GET /api/projects/:id/scans`, scan-change live messages, start-up cleanup),
  `server/lib/access.js` (`workerScanIds(user, projectId): Set<number>`, comment at line 16)
- Delete: `server/test/areaprogress.test.js` only the build-progress parts, if any (its activity tests stay)
- Test: `server/test/areas.test.js` (rewrite the cut-cloud tests), `server/test/reencode.test.js:~160-170` (drop the
  area case)

**Interfaces:**
- Produces: `GET /api/projects/:id/scans` for a worker = ready, not-deleted scans whose extent touches one of their
  areas (`extentTouches`), same `toScan` shape as for masters. `/data/scans/:id/...` serves those to that worker and
  404s the rest.
- Produces: area JSON without `url`, `progress`, `needsRebuild`, `pointCount`, `builtAt`. `status` is always `'ready'`.
  `minZ`/`maxZ` = min/max z of the ready scans touching it (null when none).
- Produces: live `{ type: 'area-changed', projectId, areaId }` to the area's audience whenever a scan touching it
  becomes ready (upload, Apply, cleaning, noise) or is deleted/restored.
- Migration 17: `UPDATE areas SET status = 'ready', needs_rebuild = 0, error = NULL;`
- Start-up: remove `<projectsDir>/<id>/areas` directories (once is fine: it is a no-op afterwards).

- [ ] **Step 1: Write the failing tests** in `server/test/areas.test.js`. Replace the cut-cloud test, the
  "needs rebuilding" test and the area-cloud file checks with:

```js
it('a new area is ready at once; no cloud is built', async () => {
  const before = inst.events.filter((e) => e.type === 'area-log').length;
  const r = await t.master.post(`/api/projects/${pid()}/areas`, { name: 'North', polygon: rect(5, 15), color: '#3b82f6', workerId: ids().jano });
  assert.equal(r.status, 201);
  assert.equal(r.data.status, 'ready');
  assert.equal(r.data.url, undefined);
  assert.equal(r.data.minZ, 255);
  assert.equal(inst.events.filter((e) => e.type === 'area-log').length, before);
  north = r.data.id;
});
it('a worker lists and reads the scans touching their area, and no others', async () => {
  const list = (await t.jano.get(`/api/projects/${pid()}/scans`)).data;
  assert.deepEqual(list.map((s) => s.id), [scanId]);
  assert.equal((await t.jano.get(list[0].url.replace('metadata.json', 'octree.bin'), { raw: true })).status, 200);
  // A worker with an area away from every scan gets nothing.
  // (fero: area at x + 1000; create it here with the master, then:)
  assert.deepEqual((await t.fero.get(`/api/projects/${pid()}/scans`)).data, []);
  assert.equal((await t.fero.get(`/data/scans/${scanId}/metadata.json`, { raw: true })).status, 404);
});
it('more than 200 corners is refused', async () => {
  const ring = Array.from({ length: 201 }, (_, i) => [X0 + 500 + Math.cos(i / 32) * 5, Y + Math.sin(i / 32) * 5]);
  const r = await t.master.post(`/api/projects/${pid()}/areas`, { name: 'Big', polygon: ring, color: '#3b82f6' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /at most 200 corners/);
});
it('a new scan over an area tells its worker (area-changed)', async () => { /* listen as jano via the existing live
  helper used elsewhere in the tests, upload(), expect an area-changed for north */ });
```

  The rebuild route test becomes: `POST /api/areas/:id/rebuild` → 404. Use the worker names `teamProject` provides
  (see `server/test/helpers.js`). If it has no second worker, make the "no scans" area for `jano` in a second
  project instead.
- [ ] **Step 2: Run** `node --test server/test/areas.test.js`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the server changes listed under Files. Keep `canUseArea`, `areaOf`, `viewArea`,
  overlap checks and activity unchanged. `validatePolygon` takes `{ maxCorners }`. Only `POST` passes 200, so existing
  larger areas still load.
- [ ] **Step 4: Run** `npm test`. Expected: all pass (fix tests elsewhere that assumed area clouds, e.g.
  `review-regressions.test.js`, `helpers.js` `fakeRun` users. Grep `data/areas` and `enqueueArea`).
- [ ] **Step 5: Commit** `git commit -m "Work areas: no cut clouds; workers read the scans touching their area"`

### Task 4: Worker / area view, Work areas screen and panel

**Files:**
- Modify: `web/src/api.ts` (`Area` type: drop `url`, `progress`, `needsRebuild`, `pointCount`, `builtAt`, `AreaProgress`;
  drop `rebuildArea`), `web/src/workspace.ts:75-83` (delete `areaScan`), `:629-651` (area view load and reload),
  `web/src/areas/screen.ts` (drop the cloud column, progress, Rebuild), `web/src/panels/areas.ts`,
  `web/src/servermsg.ts`, `web/src/texts.ts` (remove unused `area.status.*`, `area.stage.*`, `area.needsRebuild`,
  `area.cloudNotReady` …; add `area.noScans`)
- Test: `web/test/areas.test.ts` (fit box helper)

**Interfaces:**
- Consumes: `PointView.setAreaFilter` (Task 1); worker `GET /api/projects/:id/scans` and `area-changed` (Task 3).
- Produces: `areaExtent(poly: P2[], minZ: number | null, maxZ: number | null): { min: V3; max: V3 }` in
  `web/src/areas/geom.ts`, used to fit the view to the area.

- [ ] **Step 1: Write the failing test** in `web/test/areas.test.ts`:

```ts
it('the area extent is its polygon box and the scans’ heights', () => {
  assert.deepEqual(areaExtent(sq, 250, 262), { min: [X, Y, 250], max: [X + 10, Y + 10, 262] });
  assert.deepEqual(areaExtent(sq, null, null).min[2], 0);
});
```

- [ ] **Step 2: Run** `node --test web/test/areas.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** In an area view (worker or master), load the scans the same way the master view does.
  For a worker, `scans` comes from `api.scans` (now non-empty). Call `view.setAreaFilter(area.polygon)` before
  adding the clouds, then fit to `areaExtent`. With no scans, show `toast(t('area.noScans'), 'info', 7000)`
  (en: "No scan reaches this area yet.", sk: "Do tejto oblasti zatiaľ nesiaha žiadny sken."). On `area-changed` for
  the open area, reload the scan list and add or remove clouds by id (re-add a scan whose `url` changed). The Scans
  panel stays master-only. The whole-project master view sets no filter.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: PASS, no errors.
- [ ] **Step 5: Commit** `git commit -m "Area view: the project scans with the outside hidden; no cloud column"`

### Task 5: Drawing an area with a lasso

**Files:**
- Create: `web/src/areas/lasso.ts`
- Modify: `web/src/cad/tools.ts` and `web/src/cad/controller.ts` (remove the `area` tool, `onArea`, `areaOutlines`,
  the AREA command entry. Keep a hook: typing `AREA` calls `ui.onAreaCommand?.()`), `web/src/workspace.ts:205,279,377,606-607`
  (button, menu and `AREA` start the lasso; a single selected closed polyline still goes straight to
  `openAreaDialog`), `web/src/styles/app.css` (reuse `.polyclean-draft` / `.polyclean-bar` styles; snap glyph reuses
  the CAD glyph class), `web/src/texts.ts` (`area.lasso.*` hints in en and sk)
- Test: covered by Task 2 (snapping) and Task 1 (plan polygon). The lasso is DOM glue; verify it in Edge (Step 4).

**Interfaces:**
- Consumes: `snapToAreas` (Task 2), `openAreaDialog(projectId, corners: P2[], areas, onSaved)` (existing),
  `view.pointAtScreen`, `view.screenProjector`, `view.onClick`, `view.addInterceptor`, `view.onFrame`.
- Produces: `areaLasso(view: PointView, areas: () => Area[], done: (corners: P2[]) => void): { start(): void; stop(): void; readonly on: boolean; onChange(fn: () => void): void }`.

- [ ] **Step 1: Implement `areaLasso`** after polycleanui.ts. Click = corner: snapped plan point if `snapToAreas` hits.
  Its z is the drape height (below); otherwise `view.pointAtScreen` with the real pick. With no pick, use the plane
  at the previous corner's z (first corner: the ray point `pointAtScreen` returns). Enter / right click / double click
  closes (≥ 3 corners, else `poly.tooFew`), Backspace drops the last corner, Esc cancels or leaves. Outlines: every
  other area's corners at the drape height, which is `view.pickAt` at the projected corner when it lands within
  0.5 m in plan, else `area.minZ ?? 0`. Recompute the drapes only when the view stops moving, then project the
  outlines every frame. Draw the draft as an SVG polyline, closed back to the first corner, and show the snap glyph at
  `px`. On close, `done(draft.map(([x, y]) => [x, y]))` and stop.
- [ ] **Step 2: Wire it** in workspace.ts (masters only) and remove the CAD area tool code.
- [ ] **Step 3: Run** `npm test` and `npm run typecheck`. Expected: PASS, no errors.
- [ ] **Step 4: Check in Edge** against a local server (`npm run build`, then `npm start` with a test data dir, as in
  DEVELOPMENT.md). Draw an area, then draw a second one snapped onto two corners and an edge of the first, in a
  tilted view. Saving succeeds (no overlap error).
- [ ] **Step 5: Commit** `git commit -m "Work area tool: a lasso like polygon cleaning, snapping to other areas"`

### Task 6: Docs, deploy, live check

**Files:**
- Modify: `docs/guide/en.md` and `docs/guide/sk.md` ("Work areas" section, the AREA line in the drawing tools),
  `CHANGELOG.md` (Unreleased), `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` (new entry: hiding instead of cutting,
  workers receive the touching scans, owner's decision 2026-12-02), `README.md` lines mentioning area clouds

- [ ] **Step 1: Update the docs.** Guide step 2 becomes: an area is ready at once, and the worker sees the project's
  scans with everything outside the area hidden. Drawing: corners over the 3D view like Polygon cleaning, snapping to
  the corners and edges of other areas.
- [ ] **Step 2: Run** `npm test`, `npm run typecheck`, `npm run build`. Expected: all pass. Commit
  `"Docs: work areas without cutting"` and push (`git push origin main && git push gitea main`). Wait for CI green on
  both.
- [ ] **Step 3: Before deploying,** check on the live VM that no upload or conversion is running (memory rule). Count
  areas with more than 200 corners (`SELECT id, json_array_length(polygon) FROM areas WHERE json_array_length(polygon) > 200`).
  If any exist, tell the owner: they still save and load, but the filter needs splitting. Fix in Task 1 by encoding
  more than one row before deploying.
- [ ] **Step 4: Deploy** with `sudo TP_VERSION=main TP_REINSTALL=1 tracepoint-update` on the VM. Check the service is
  active and the old `areas` directories are gone.
- [ ] **Step 5: Live check** in Edge: open an existing area as master (outside hidden, opens at once), draw a test
  area snapped to an existing one, then delete the test area.
