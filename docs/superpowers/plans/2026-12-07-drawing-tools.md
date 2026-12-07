# Drawing tools and v1.2.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner's 2026-12-07 list: intersection tool, two snapping fixes, lineweights, parcel range, no auto file
picker, no Line tool, codes only on single points, and three leftovers; released as v1.2.0 with `positive-jtsk`.

**Architecture:** Browser changes in `web/src` (TypeScript, three.js, tested with `node --test` on pure modules in
`web/test`); server changes in `server/` (Express, SQLite, tests in `server/test`). Pure geometry goes in
import-free modules so it can be unit-tested.

**Tech Stack:** Node 24, TypeScript, three.js LineMaterial/LineSegments2, Express 5, node:test.

**Spec:** `docs/superpowers/specs/2026-12-07-drawing-tools-design.md`

## Global Constraints

- Branch `drawing-tools` (on top of `positive-jtsk`); no DB migrations (rollback must stay clean).
- Coordinates float64 on the server; scene relative to the project origin.
- Every user-visible text in `web/src/texts.ts` in both en and sk.
- Commit messages: no `Co-Authored-By` line (owner's rule for this repo).
- `npm test` and `npm run typecheck` green before every commit; never weaken a check.
- Deploy to live (`sudo TP_VERSION=drawing-tools TP_REINSTALL=1 tracepoint-update`) only after the idle check.

## Review Focus

1. Intersection of two segments that are nearly parallel (|cross| tiny): no point 10 km away — refuse above a
   distance limit (1 km from the clicked segments) with a status message. Test in Task 3.
2. Clicking the same line twice for the intersection: refused with a message, not a point at a vertex. Test in Task 3.
3. NEA on a segment with one end behind the camera (project() returns null): still snaps on the visible part, no
   crash. Test in Task 4.
4. Class-hidden cloud points (Display → classes unticked) must never be picked by the cursor. Test in Task 5.
5. Parcel range from an old/malformed pref or query (`range=abc`, `range=99999`): server clamps to 30…500, client
   falls back to 100. Test in Task 8.

---

### Task 1: Import dialog waits for "Choose file"

**Files:** Modify `web/src/importexport.ts:150` (delete `file.click();` at the end of the import dialog).

- [ ] Step 1: Remove the call; make sure the visible "Choose file" control is the `<input type=file>` (or a button
  that calls `file.click()` on click).
- [ ] Step 2: `npm run typecheck` → no errors. In the browser: Import DXF/TXT opens only the dialog.
- [ ] Step 3: Commit `Import dialog no longer opens the file picker by itself`.

### Task 2: Remove the Line tool; codes only for single points

**Files:** Modify `web/src/cad/tools.ts` (ToolName, DrawTool `line` case), `web/src/cad/controller.ts:36`
(aliases `L`, `LINE`), `:464`, `:795-806`, `:822-826`, `web/src/workspace.ts:174` (DRAW_TOOLS entry),
`web/src/panels/tool.ts:38-41`, `web/src/cadicons.ts` (drop LineIcon if unused), `web/src/texts.ts`
(`cad.tool.line` only if unused elsewhere). Test: `web/test/tools.test.ts`, `web/test/vertexpoints.test.ts`.

**Interfaces:** Produces `ToolName = 'point' | 'polyline' | 'circle' | 'vertexpoints' | 'intersection'`
(`'intersection'` is added in Task 3). `EntityType` in `api.ts` keeps `'line'`.

- [ ] Step 1: Tests: `tools.test.ts` — `new DrawTool('line')` no longer type-checks (delete line-tool tests);
  add `it('polyline vertex points carry no code')` for the item builder (see Step 3) expecting `props` without `code`.
- [ ] Step 2: Run `npm test` → the new test fails.
- [ ] Step 3: Implement: remove the tool and its aliases; `pointItems(pts, withCode: boolean)` — vertex points of
  polylines and the vertexpoints tool pass `false`; `ToolPanel.setTool` shows the code box only for `point` and
  `intersection`; `showPendingPoints` previews without code. Existing `line` entities keep rendering/snapping/editing.
- [ ] Step 4: `npm test && npm run typecheck` → pass.
- [ ] Step 5: Commit `Line tool removed (polyline draws lines); codes only on single points`.

### Task 3: Intersection tool

**Files:** Create `web/src/cad/intersect.ts` (pure). Modify `web/src/cad/tools.ts` (ToolName),
`web/src/cad/controller.ts` (click handling like `vertexpoints`, alias `IN`, `TOOL_KEYS`), `web/src/workspace.ts`
(DRAW_TOOLS entry after vertexpoints), `web/src/cadicons.ts` (`IntersectionIcon`, two crossing lines and a dot,
same style as the others), `web/src/texts.ts`. Test: create `web/test/intersect.test.ts`.

**Interfaces:**
- Produces `intersect(a: [V3, V3], b: [V3, V3], maxDist = 1000): { p: V3; onExtension: boolean } | { error: 'parallel' | 'far' }`
  — plan crossing of the two infinite lines; height along `a` (linear, also beyond its ends);
  `onExtension` when the crossing is outside either segment (parameter < 0 or > 1); `'far'` when the crossing is more
  than `maxDist` m from both segments; `'parallel'` when |cross| < 1e-9 × |a|·|b|.
- Consumes `pickLinework` (vertexpoints.ts) and a new `pickSegment(e: Linework, project, px): [V3, V3]` (nearest
  screen segment of the picked line/polyline; put it in `vertexpoints.ts` beside `pickLinework`).

- [ ] Step 1: Tests in `intersect.test.ts`:
  - crossing `[[0,0,0],[10,0,10]]` × `[[5,-5,0],[5,5,0]]` → `p` `[5,0,5]`, `onExtension` false;
  - `[[0,0,0],[4,0,4]]` × `[[5,-5,0],[5,5,0]]` → `p` `[5,0,5]`, `onExtension` true;
  - parallel `[[0,0,0],[1,0,0]]` × `[[0,1,0],[1,1,0]]` → `{ error: 'parallel' }`;
  - nearly parallel, crossing 5 km away → `{ error: 'far' }`;
  - national-grid sized values (−474215.94, −1180957.33) stay exact to 1e-6.
  - `pickSegment` returns the polyline segment nearest the cursor.
- [ ] Step 2: `npm test` → fails (module missing).
- [ ] Step 3: Implement `intersect` and `pickSegment`; controller: first click stores segment 1 (highlighted via
  `renderer.setHover`), second click on a **different** segment (same segment → status `cad.intersectSame`) creates
  one point through the same path as the Point tool (next number, current code), status says number and
  "on extension" when so; Esc clears the first pick. Prompts `cad.intersectFirst` / `cad.intersectSecond`.
- [ ] Step 4: `npm test && npm run typecheck` → pass. Browser: two walls of a building → corner point.
- [ ] Step 5: Commit `Intersection tool: click two lines, a point at their crossing (also on extensions)`.

### Task 4: Snapping bug — NEA marker beside the cross

Use superpowers:systematic-debugging. **Files:** `web/src/cad/snaps.ts:95-103, 116-118`, test `web/test/snaps.test.ts`.

- [ ] Step 1: Reproduce in a test with a perspective `project` (simple pinhole: `x/z`, `y/z`) and a long segment
  receding from the camera: the snap's `px` must be within 0.5 px of the cursor's foot on the screen segment.
  Hypothesis to confirm: `lerp(s[0], s[1], o.t)` uses the screen parameter as the 3D parameter.
- [ ] Step 2: Also check the cross element vs `this.local(e)` (CSS offset, border, devicePixelRatio) in the browser
  on live: hover a drawn point with snaps off; the cross centre must sit on it. Record the finding in the commit.
- [ ] Step 3: Fix: convert the screen parameter to the 3D one (perspective-correct: `t3 = t·wa / ((1−t)·wb + t·wa)`
  using the clip w of each end, exposed by a `projectW` or by projecting both ends in clip space), and clip segments
  with one end behind the camera to the near plane instead of skipping them (Review Focus 3).
- [ ] Step 4: `npm test` → pass. Commit `NEA snaps where the cross is (perspective-correct)`.

### Task 5: Snapping bug — click lands on a point the cross is not on

Use superpowers:systematic-debugging. **Files:** `web/src/viewer/pick.ts`, `web/src/viewer/pointview.ts:728-770`,
`web/src/cad/snaps.ts`, tests `web/test/pick*.test.ts` (create `web/test/pick.test.ts` if none).

- [ ] Step 1: Reproduce on live (project 6, Púchov) with the owner's description; log for one click: cursor px,
  snap kind and px, cloud pick px. Candidates, to confirm or reject one by one:
  a. `pickNearest` takes the point **nearest the camera** within 6 px, not the one nearest the cursor;
  b. class-hidden points (Display → classes) are pickable though not drawn;
  c. `findSnap` markers (MID/END/INT of lines behind the cloud) win within 10 px.
- [ ] Step 2: Write a failing test for each confirmed cause (e.g. a: two points, the nearer one 5 px off, the farther
  one at the cursor → picks the one at the cursor when both are within a small depth band; b: a source with a
  `hidden` mask built from the class mask → never picked).
- [ ] Step 3: Fix the confirmed causes only (a: rank by screen distance among points within the front depth band;
  b: pass the class mask into `PickSource.hidden`).
- [ ] Step 4: `npm test` → pass. Commit `Cursor picks the point under the cross` (message names the confirmed cause).

### Task 6: Lineweights in the 3D view with a "Show lineweights" switch

**Files:** Modify `web/src/cad/render.ts:148` (one LineMaterial per distinct pixel width), `web/src/cad/linetypes.ts`
(add `lineweightPx(w: number): number`), `web/src/cad/aids.ts` or the status-bar toggles (LWT button beside the snap
toggles, pref `cad-lwt`, default false), `web/src/texts.ts`. Test `web/test/linetypes.test.ts` (create).

**Interfaces:** `lineweightPx(w)`: −3 (default) and 0 → 2 (today's width); otherwise `max(1, round(w / 100 × 3.78))`
(96 dpi: 1 mm = 3.78 px), capped at 12.

- [ ] Step 1: Tests: `lineweightPx(-3) === 2`, `lineweightPx(0) === 2`, `lineweightPx(25) === 1`,
  `lineweightPx(100) === 4`, `lineweightPx(211) === 8`.
- [ ] Step 2: `npm test` → fails.
- [ ] Step 3: Implement; renderer groups linework by `lwt ? lineweightPx(layer.lineweight) : 2`; LWT toggle redraws.
- [ ] Step 4: `npm test && npm run typecheck` → pass; browser: layer at 1.00 mm draws thicker with LWT on.
- [ ] Step 5: Commit `Lineweights in the 3D view (LWT switch, off by default)`.

### Task 7: C-KN parcel range

**Files:** `server/lib/parcels.js` (`tilesFor(extents, margin = MARGIN)`, `parcelsNear(parcels, extents, margin)`),
`server/app.js:505-513` (query `range`), `web/src/api.ts:297` (`getParcels(projectId, range)`),
`web/src/viewer/display.ts` (`parcelRange: 30 | 100 | 250 | 500`, default 100, validated on load),
`web/src/panels/display.ts:147` (select beside the toggle), `web/src/viewer/parcellayer.ts` (refetch on change).
Tests `server/test/parcels.test.js`, `web/test/display.test.ts`.

- [ ] Step 1: Tests: `tilesFor` with margin 500 covers tiles 500 m out; GET `/parcels?range=250` returns a parcel
  200 m from the scan and not one 300 m away; `range=abc` → 100, `range=99999` → 500,
  `range=5` → 30 (Review Focus 5); display prefs with `parcelRange: 77` load as 100.
- [ ] Step 2: `npm test` → fails.
- [ ] Step 3: Implement (server clamps to 30…500; the default stays 100 for a missing `range`).
- [ ] Step 4: `npm test && npm run typecheck` → pass. Commit `Cadastre parcels: range 30/100/250/500 m (Display)`.

### Task 8: Heavy jobs sized from the machine

**Files:** `server/lib/parallel.js:11-13`, `server/lib/noisepreview.js:16`, a shared helper in `server/lib/parallel.js`
`jobWorkers({ reserveCores = 2, perWorkerBytes, reserveBytes = 2 * 2**30 })` using `os.availableParallelism()` and
`os.freemem()` (MemAvailable from `/proc/meminfo` when present, as normals.py does). Test `server/test/parallel.test.js`.

- [ ] Step 1: Tests with injected `{ cores, availBytes }`: 16 cores, plenty RAM → 14; 16 cores, RAM for 3 → 3;
  1 core → 1; never below 1.
- [ ] Step 2: `npm test` → fails. Step 3: implement, replace the fixed 6 and 8. Step 4: pass.
- [ ] Step 5: Commit `Job workers sized from the cores and free memory, not fixed caps`.

### Task 9: Bin restore tells area workers

**Files:** `server/routes/trash.js:24-30` (after a restore, for each restored scan send `area-changed` to the
master and the worker of each area in `areasTouching`; for a restored project, the areas of its scans), reuse
`areasTouching` from `server/lib/convert.js:39`. Test `server/test/bin.test.js` (listen like `areas.test.js:147`).

- [ ] Step 1: Test `restoring a scan tells the worker of an area it touches (area-changed)`.
- [ ] Step 2: fails → Step 3: implement → Step 4: `npm test` passes.
- [ ] Step 5: Commit `Bin restore tells the workers of the areas the scan touches`.

### Task 10: Area editing leftovers

**Files:** `web/src/areas/edit.ts`, `web/src/areas/editkeys.ts`, `web/src/areas/snap.ts`,
`server/routes/areas.js:132` (POST `/areas/shape`). Tests `web/test/areaeditkeys.test.ts`, `web/test/areasnap.test.ts`,
`server/test/areashape.test.js`.

- [ ] Step 1: Failing tests, one per item:
  - `Ctrl+Z with an empty stack is not consumed` (editkeys returns `false` so the CAD undo runs);
  - `snapping onto a neighbour's corner keeps the corner` (areasnap: corner snapped to a neighbour's vertex stays in
    the outline, shared);
  - `/areas/shape sends area-changed to the area that gained ground` (server);
  - `the neighbour preview after "+" uses the new corner's ground height` (edit: height from the ground lookup,
    not 0/the old corner).
- [ ] Step 2: fail → Step 3: fix each → Step 4: `npm test` passes.
- [ ] Step 5: Commit `Area editing: empty undo, neighbour corner snap, gained area notified, preview heights`.

### Task 11: Try on live, then release v1.2.0

- [ ] Step 1: Push branch to origin and gitea; idle check on the VM (uploads dir, scan status, new photos);
  `sudo TP_VERSION=drawing-tools TP_REINSTALL=1 tracepoint-update`; smoke: `curl -sk https://127.0.0.1:3400/` → 302.
- [ ] Step 2: Owner tries it. On their OK: CHANGELOG (1.2.0: positive S-JTSK + this list), `docs/guide/{en,sk}.md`
  (Intersection tool, LWT, parcel range; Line tool gone), `package.json` 1.2.0; fast-forward `main`, annotated tag
  `v1.2.0`, push main + tag to origin and gitea; GitHub release; `sudo tracepoint-update` on live.
- [ ] Step 3: Delete `/var/lib/tracepoint/backup-before-jtsk-flip` and the scan 28 normals-proof copy only after the
  owner confirms.
