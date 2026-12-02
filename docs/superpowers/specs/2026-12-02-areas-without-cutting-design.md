# Work areas without cutting

Date: 2026-12-02. Approach A, chosen by the owner.

## Why

Making a work area today means the server cuts a separate point cloud for it from every scan it touches and converts
it (PotreeConverter). The owner finds this far too slow. Polygon cleaning shows that hiding points in the viewer is
instant; work areas should work the same way. Drawing an area should feel like polygon cleaning, and snapping to the
outlines of existing areas while drawing a new one does not work properly today.

## Goals

1. An area is usable the moment it is saved: no cutting, no build queue, no "Rebuild cloud".
2. A worker in their area sees the project's own scans with everything outside the area outline hidden (plan polygon,
   full height), the way pending deletions hide points.
3. Drawing an area works like polygon cleaning: corners clicked over the 3D view, the view can still turn and zoom,
   Enter / right click / double click closes, Backspace removes the last corner, Esc cancels.
4. While drawing, corners snap to the corners and edges of existing areas, reliably and in any view.

## Non-goals

- Keeping the cut clouds as an option (approach B was rejected).
- Sending workers only the scan parts near their area (approach C). Can come later if downloads get too big.

## Constraints and owner decisions

- **Workers may receive the whole cloud** of the scans touching their area (owner: "i dont mind if workers get all of
  the data in the background"). What must hold: workers draw and use features only inside their area, and never see
  other people's work. The server already enforces both for drawing (access.js `canChangeEntity`,
  `visibleEntities`/`inArea`, live-message audiences). These rules stay unchanged.
- Picking already skips hidden points (pointview `pickAt` uses the deletion filter), so snapping to the cloud,
  measuring and drawing on the cloud cannot reach points outside the area once the area filter goes through the same
  path.
- Point export for workers is already clipped to the area polygon from the scans (pointexport.js). It stays.
- Photos: workers already see only photos taken inside their areas. That stays.

## Approaches

- **A (chosen):** the area works like a permanent "Delete other". Workers load the normal scans and the viewer hides
  everything outside the polygon. Cutting is removed.
- B: hide at once and still build a cut cloud in the background. Rejected: it keeps the slow job and two kinds of
  area clouds that nothing needs.
- C: like A, but the server sends only the octree nodes near the area. Not needed because sharing the data is not a
  concern. Possible later.

## Design

### Server

- **Scans for workers.** `GET /api/projects/:id/scans` returns, for a worker, the ready scans whose extent touches
  one of their own areas (`extentTouches`). `visibleScan` (used by `/data/scans/...`) lets a worker read a scan that
  touches one of their areas, and still refuses all others. Scan management (upload, delete, rename, noise, classify)
  stays master-only as it is now.
- **No area builds.** `POST /projects/:id/areas` saves the area and returns it ready: no `enqueueArea`. The converter's
  area build (`buildArea`, the area queue, `areaProgress`), `markAreasStale` and the
  `/areas/:id/rebuild` and `/data/areas/...` routes are removed. A new migration sets `status = 'ready'` and
  `needs_rebuild = 0` for every area (the columns stay; dropping them is not worth a table rebuild). At start-up the
  old cut clouds (`<projects>/<id>/areas/<areaId>`) are deleted once, which frees the disk space.
- **Heights.** `minZ`/`maxZ` of an area (used for the coloured blocks and the worker's extent) come from the z range
  of the scans touching it, computed when the area list is read. No stored values.
- **Corner limit.** The shader holds up to 200 corners per polygon (deletions.ts `DELETION_TEXELS`). New areas with
  more than 200 corners are refused with a readable message. If an existing area has more, the viewer splits it into
  several rows. Builder's call: whichever is simpler and correct, as long as such an area still shows correctly.

### Viewer

- **The area filter.** A plan polygon becomes one `keep` deletion with a polygons shape whose matrix `m` maps an
  origin-relative point to (x, y) with w = 1 (a top-down orthographic "camera"), and whose corners are the area's
  corners relative to the project origin. The shader, `deletionKeeps` and picking then need no new code path.
  `PointView` gets a separate "area filter" that is added to every scan's deletion list. It is kept apart from the
  pending deletions, so refreshing those does not drop it. Masters opening an area view get the same filter.
- **Worker / area view.** The area view loads the project scans that touch the area (as the master view loads all
  scans) instead of `areaScan(area)`, sets the area filter and fits the view to the area polygon. The Scans panel stays
  master-only.
- **Work areas screen and panel.** The cloud column, build progress, "needs rebuilding" badge and Rebuild button are
  removed. The "point count" of an area is no longer known, so it is not shown.

### Drawing an area (masters)

- The AREA tool (button, `AREA`, menu) runs a lasso like polycleanui.ts. A click puts a corner on the cloud point
  under the cursor. If there is none, the corner goes on the horizontal plane at the previous corner's height, or for
  the first corner at the height of the view's pivot. The draft outline follows the view while it turns and zooms.
  Closing gives the corners' (x, y) to the existing `openAreaDialog`.
- **Snapping.** Each existing area outline is draped at the ground height of the cloud: each corner gets the height of
  the cloud under it, or the area's minZ when there is no cloud. It is projected to the screen every frame. A click
  within 10 px of an existing corner takes that corner's exact (x, y). Otherwise a click within 10 px of an edge takes
  the nearest point on that edge in plan. A snap glyph shows before the click, as in the CAD tools. Exact corner
  coordinates make shared borders pass the server's overlap check (1 mm tolerance). The current suspected cause, outlines
  at the area's lowest point (`workspace.ts:607`), is first reproduced and confirmed by a test.
- "Turn a selected closed polyline into an area" stays as it is.
- The old CAD `area` tool code in tools.ts / controller.ts is removed.

### Docs

User guide (en, sk) "Work areas" section, CHANGELOG, ARCHITECTURE.md / DECISIONS.md: no cut clouds, an area is ready
at once, workers' browsers receive the scans touching their area.

## Tests

- Server: a worker gets only the scans touching their areas from the list and the data route, and a 404 for others.
  Creating an area makes no build. Migration sets old areas ready. More than 200 corners is refused.
- Viewer (node --test, no DOM): the plan-polygon encoding hides exactly the points outside the polygon at any height.
  Area snapping (pure function: screen corners and edges → snapped plan point) prefers corners, then edges, and returns
  nothing beyond 10 px.
- Live check after deploy: draw an area beside an existing one with snapping and save it (no overlap error). Open it
  as a worker and check it shows at once with the outside hidden.

## Left to the builder

Names, file layout, how the lasso shares code with polycleanui.ts, and how the drape heights are sampled (pick at
the projected corner, cached per area until the view stops).
