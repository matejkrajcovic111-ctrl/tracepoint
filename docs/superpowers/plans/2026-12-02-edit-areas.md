# Editing Work Areas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Masters reshape saved work areas: move, add and delete corners (shared corners move together), and move a
whole area. Drawing cut off goes to the area now covering it.

**Architecture:** One server endpoint saves new outlines for several areas at once (validated together, one
transaction) and reassigns cut-off objects. A browser edit mode (`web/src/areas/edit.ts`) draws handles over the
view like the area lasso, built on import-free helpers (`web/src/areas/shape.ts`).

**Tech Stack:** Node 24 + Express + node:sqlite, TypeScript + three.js, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-02-edit-areas-design.md`

## Global Constraints

- Areas: 3–200 corners, valid polygons, no overlap (1 mm shared border fine), checked for all changed areas together;
  all or nothing.
- Masters only. Workers' drawing rules unchanged.
- User texts in `web/src/texts.ts` (en + sk); server messages translated in `web/src/servermsg.ts`.
- `npm test` and `npm run typecheck` before each commit; no Claude credit lines in commits.
- Release as v1.0.2 (tag, GitHub release, Gitea tag), deploy after the pre-deploy idle check.

## Review Focus

1. Moving a shared corner onto a spot that makes a third area overlap: refused, nothing saved (Task 1 test).
2. Undo after the server refused a step: the stack holds only saved steps (Task 3: a step is pushed after a 200).
3. A worker with the changed area open: filter and Reset view follow the new outline (Task 3 wiring, live check).
4. An object touching both the old and new outline stays; one wholly outside moves (Task 1 test).
5. Deleting a corner shared with a neighbour removes it from both, and neither drops below 3 (Task 2 test).

---

### Task 1: Server — save new outlines, reassign drawing

**Files:** Modify `server/routes/areas.js`, `server/lib/areas.js` (`ownerAfter`); Test `server/test/areas.test.js`,
`server/test/areas-geom.test.js`.

**Interfaces:**
- Produces: `POST /api/projects/:id/areas/shape` body `{ areas: [{ id, polygon }] }` → `200` list of updated areas
  (`toArea`). 400 bad polygon / >200 corners, 409 overlap (`This area overlaps the area "{}". …`), 403 workers,
  404 unknown area or another project's.
- Produces: `ownerAfter(areas: {id, poly}[], e: {type, geometry}, current: number): number | null` — `current` if
  `entityTouches(current's poly)`, else the first area with `entityInside`, else the first with `entityTouches`,
  else `null`.

- [ ] Tests (RED): two neighbours sharing x = 15 (North 5…15, South 15…25): moving the shared corners to x = 18 in
  both saves (201→200), both outlines change; an object of North at x 7 stays; a point of South at x 16 moves to
  North; a point of South at x 30 cut off (South now 18…25 moved left edge → make South 18…25 and test a point at
  16 goes North) — and a shape overlapping a third area → 409 with no outline changed; 201 corners → 400; worker →
  403. `ownerAfter` unit cases in areas-geom.test.js.
- [ ] Implement in a `tx`: validate all, overlap check against the new set plus unchanged areas, UPDATE polygons,
  for each live entity with `area_id` in the changed set compute `ownerAfter` (all project areas, new shapes) and
  UPDATE `area_id` where it differs. Send `area-changed` per changed area to masters + its worker, and
  `entities-reload` to the workers of every area that gained or lost objects.
- [ ] `npm test` green → commit `Areas: save new outlines; drawing follows the ground`.

### Task 2: Shape helpers (pure)

**Files:** Create `web/src/areas/shape.ts`; Test `web/test/areashape.test.ts`.

**Interfaces:** (P2 = [number, number], `Shapes = Map<number, P2[]>`)
- `linkedCorners(shapes, areaId, index, tol = 0.001): { id: number; index: number }[]` — that corner and every other
  area's corner within tol.
- `moveCorner(shapes, areaId, index, to: P2): Shapes` — moves the linked corners; returns only changed areas.
- `insertCorner(shapes, areaId, afterIndex, at: P2): Shapes` — a new corner after `afterIndex` (also into a
  neighbour whose edge has the same two end corners, so the shared border stays shared).
- `deleteCorner(shapes, areaId, index): Shapes | null` — removes the linked corners; null if any area would keep < 3.
- `translate(poly: P2[], d: P2): P2[]`.

- [ ] Tests (RED): linked within 1 mm, not 2 mm; move changes both areas; insert into a shared edge adds the corner
  to both; delete a shared corner removes it from both; delete leaving 2 → null; translate.
- [ ] Implement; tests green → commit `Area shapes: linked corners, insert, delete, translate`.

### Task 3: Edit mode in the browser

**Files:** Create `web/src/areas/edit.ts`; Modify `web/src/api.ts` (`shapeAreas(projectId, areas)`),
`web/src/panels/areas.ts` (hook `edit(a)` + a pencil button per row, masters), `web/src/workspace.ts` (create the
editor after the lasso; exclusive with lasso, polygon cleaning and CAD tools; area views react to `area-changed`
for their area: `setAreaFilter`, `setHome`, `setOnly`, blocks), `web/src/texts.ts`, `web/src/styles/app.css`.

**Interfaces:** `areaEditor(view, areas: () => Area[], save: (list: {id, polygon}[]) => Promise<Area[]>)` →
`{ edit(id): void; stop(): void; readonly on: boolean; onChange(fn) }`.

- [ ] Implement: a bar (area name, hint, **Move area**, ✕), SVG handles at the corners (draped at the corner's
  ground via `DrapeCache`) and "+" at edge middles. Click handle → it follows the cursor (snapping with
  `snapToAreas` against the other areas, else the cloud pick, else the previous height's plane); click → `moveCorner`
  → save. Click "+" → `insertCorner` then the new corner follows. Handle selected + Delete → `deleteCorner` → save.
  Move area: click base, click target → `translate` → save. Each saved step pushes the previous outlines; Ctrl+Z /
  Ctrl+Y send them back through `save`. A refused save shows the server's message and changes nothing.
- [ ] Typecheck and full suite green → commit `Edit work areas: corner handles, shared corners, move, undo`.

### Task 4: Docs, review, release v1.0.2

- [ ] Guide en/sk "Work areas" (editing), CHANGELOG 1.0.2, version 1.0.2, build.
- [ ] Final review (fresh reviewer), fix Critical/Important with tests.
- [ ] Push GitHub + Gitea, wait for GitHub CI, tag v1.0.2, GitHub release, idle check, `sudo tracepoint-update`,
  verify version, migration-free, logs.
