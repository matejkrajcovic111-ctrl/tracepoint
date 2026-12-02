# Editing work areas

Date: 2026-12-02. Owner's choices: drawing left outside goes to the area now covering it (A); corner handles (1).

## Why

An area's outline is fixed once saved. Masters need to move corners and whole areas, and enlarge one area while its
neighbour shrinks, without deleting and redrawing.

## Goals

- **Edit area** (masters): select an area (Work areas panel, or click its outline/block in the 3D view) and its
  outline shows a handle on every corner and a "+" in the middle of every edge.
  - Click a handle, then click its new place: the corner moves. Snapping as in the area lasso (other areas' corners and
    edges, else the cloud point clicked); the view still turns and zooms; Esc cancels the move.
  - Corners of other areas lying on the grabbed corner (within 1 mm) move with it: dragging a shared border corner
    enlarges one area and shrinks the other in one step.
  - Click a "+": a new corner there, which then moves like any corner.
  - A handle selected and Delete: the corner goes (at least 3 stay; a shared corner goes from every area that has it).
  - **Move area**: base point, then target; the whole outline moves (neighbours do not).
  - Every step is saved at once, all changed areas together, and Ctrl+Z / Ctrl+Y undo and redo the steps of this
    editing session (each sends the earlier outlines back through the same save). Esc with nothing grabbed, or the
    bar's ✕, ends editing.
- **Drawing follows the ground (A).** After a save, an object whose area no longer touches it goes to the area that
  contains it entirely, else to the first area it touches, else to the whole project. Objects still touching their
  area stay. The new area's worker can then change it, as when an area is reassigned.
- Workers with one of the changed areas open see the new outline at once (filter, blocks, Reset view) and the
  drawing that moved in or out.

## Non-goals

- Redrawing an outline with automatic trimming of neighbours (approach 2), area ↔ polyline round trips (approach 3).
- Splitting or merging areas.

## Constraints

- Areas never overlap (shared border fine, 1 mm), have 3–200 corners, valid polygons: checked on every save for all
  changed areas against each other and the rest, all or nothing.
- Masters only; workers' rules stay (they draw only inside their area).

## Approaches

1. **Corner handles (chosen):** precise, shared borders stay exactly shared, works like editing a polyline.
2. Redraw with automatic neighbour trimming: quick for big changes, but computed neighbour shapes can leave slivers,
   and it needs a polygon-clipping library.
3. Through a polyline: little new code, clumsy, neighbours not linked.

## Design

- **Server:** `POST /api/projects/:id/areas/shape` `{ areas: [{ id, polygon }] }` (masters): validates each polygon
  (`validatePolygon`, max 200), checks no overlap among the new shapes and the other areas, writes them in one
  transaction, reassigns objects of the changed areas by the rule above (plus whole-project objects are not touched),
  and sends `area-changed` for each changed area to masters and its worker, and `entities-reload` to workers whose
  areas gained or lost objects. Returns the updated areas.
- **Browser:** `web/src/areas/edit.ts`: the edit mode (handles drawn as an SVG over the view like the lasso, shared
  corner detection, insert/delete/move, Move area, the session's undo/redo stack). Pure helpers (which corners move
  together, inserting/removing a corner, translating) in an import-free module with node tests. Entry: Work areas
  panel (an edit button per area) and the area's right-click/selection in 3D is left to the builder.
- **Area views** react to `area-changed` for their own area by updating the filter, Reset view extent and blocks.

## Tests

Server: reshape two neighbours by moving a shared corner (saved together); an overlapping shape is refused and
nothing changes; >200 corners refused; objects cut off go to the neighbour / whole project, touching ones stay;
workers cannot reshape. Browser (node): shared-corner grouping within 1 mm, insert and delete corner (min 3),
translate. Live check: move a shared corner between two areas, undo it.

## Left to the builder

Handle look and sizes, how an area is selected in 3D, texts.
