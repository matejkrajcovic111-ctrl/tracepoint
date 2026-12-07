# Drawing tools, snapping fixes, lineweights, parcel range and leftovers (v1.2.0)

Owner's list of 2026-12-07, agreed in conversation. Everything goes on branch `drawing-tools` (built on
`positive-jtsk`), is tried on live, and is released together with the positive S-JTSK change as **v1.2.0**.

## Why

The owner draws with tracepoint the way they draw in 3Dsurvey. Several things get in the way: a file dialog that opens
by itself, a missing intersection tool, snaps that land beside the cross or on the wrong point, lineweights that
never show, and cadastre parcels that stop 30 m from the scans.

## Goals

1. **Import dialog (DXF/TXT):** opening it no longer opens the system file picker by itself; the user clicks "Choose
   file".
2. **Intersection tool:** a new toolbar tool. Click line 1, click line 2 (lines and polyline segments): a point is
   created at their crossing in plan.
   - Also where the crossing lies on the extension of one or both segments (apparent intersection). The status bar says
     so ("on extension").
   - Parallel segments: nothing is made; the status bar says why.
   - Height: interpolated along the **first** clicked segment (extended linearly when on its extension).
   - The point gets the next point number and the current code, like a Point-tool point; one undo step.
3. **Snapping bug: NEA marker beside the cross.** Find the cause first (systematic debugging). Suspect, unverified:
   `findSnap` maps the on-screen parameter `t` linearly to 3D (`lerp(a, b, t)`), which is wrong under perspective.
4. **Snapping bug: clicking snaps to a point the cross is not on.** Reproduce on real data first, then fix the cause.
5. **Remove the Line tool** (drawing only). Existing `line` entities and DXF LINEs keep displaying, selecting,
   editing, snapping and exporting. Any shortcut/command that started the Line tool goes too.
6. **Codes only for single points:** the code from Tool settings goes only to points made by the Point tool (and the
   new Intersection tool). Points on polyline vertices ("points at vertices", vertexpoints tool) get no code. The
   code field is shown only while a point-making tool is active.
7. **Lineweights in the 3D view:** each line/polyline/circle draws with its layer's lineweight. A "Show lineweights"
   switch (AutoCAD LWT style), off by default and saved per user, turns it on. Default (-3) and 0 draw at today's
   width; mm values scale to screen pixels like AutoCAD's display (fixed px per mm, not zoom-dependent).
8. **C-KN parcel range:** a choice in the Display panel next to the existing parcels toggle: 30 / 100 / 250 / 500 m
   around the scans, default 100 m, saved per user. The server takes the range as a parameter (clamped to ≤ 500 m),
   so the existing tile cache keeps working.
9. **Leftover 8, heavy jobs:** the fixed caps in `server/lib/parallel.js` (6) and `noisepreview.js` (8) are sized
   from the machine at run time (cores, free RAM, with a margin), like normals already are.
10. **Leftover 9:** restoring from the bin notifies workers whose area the restored objects touch, as a fresh drawing
    does.
11. **Leftover 10, area editing:** neighbour preview heights after "+", the gained area gets area-changed, Ctrl+Z on
    an empty stack is not eaten, snapping onto a neighbour's corner no longer silently drops it. (Undo stays
    last-writer-wins: a design limit, not a bug.)

## Non-goals

- No change to how existing lines are stored; no data migration (rollback to v1.1.0 must stay clean, apart from the
  S-JTSK migration already on the branch).
- No 3Dsurvey-identical look; tracepoint's own toolbar style and icons.

## Approaches considered

- Intersection on real crossings only vs. also on extensions: **extensions too** (building corners from two walls;
  owner agreed). Height from the first line vs. the average: **first line** (predictable; my call, shown to owner).
- Lineweights always on vs. a switch: **switch, off by default**, so dense drawings stay readable (AutoCAD habit).
- Parcel range free number vs. fixed choices: **fixed choices**, bounded load on the cadastre service.

## Constraints

- Coordinates float64 on the server, scene relative to the project origin.
- Tests with each change where the code allows (`node --test`); never weaken a check.
- Deploy after the idle check; no Claude credit in commits.

## Left to the builder

Icon for the Intersection tool (drawn in `cadicons.ts` style), exact pixel width per mm, wording of status texts
(en + sk), and how the parcel range reaches the server (query parameter on the existing parcels request).
