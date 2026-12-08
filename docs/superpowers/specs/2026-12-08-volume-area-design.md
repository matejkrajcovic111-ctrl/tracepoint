# Volume and area (temporary measurements)

Owner's choice of 2026-12-08. Branch `ui-simple`.

## Why

Stockpiles, pits and surfaces are measured in opcviewer today; the owner wants the same in tracepoint, next to the
drawing. Results are for the person measuring only: nothing is saved, others do not see it.

## Goals

- A new top menu **Výpočty / Calculations** with **Objem / Volume** (VOL) and **Plocha / Area** (AR).
- Both: click points around the outline (snaps as when drawing), Enter (or right-click) finishes, Esc cancels.
- **Volume** = opcviewer's calculation (base plane through the clicked points, mean height per grid cell, 5 cm or
  coarser where the scan is thinner, holes filled from neighbours): volume above / below the base, net, outlined
  area, max height / depth, tonnes from a density typed in. Cells counted show green (above) and red (below).
- **Area**: plan area and perimeter of the outline at once; with scans, the real surface area over the scanned
  ground too. The outline shows filled in its own colour (blue).
- Points used are the ones on screen: visible scans, visible classes, without points pending deletion.
- Computed on the server (one pass over the scans' octree nodes under the outline, in a worker thread), never
  blocking the app.
- Temporary: a result box in the 3D view; Esc or its × removes the result and its colours. Nothing is stored.

## Non-goals

Saving, sharing, exporting results; volumes between two surfaces or two scans.

## Approaches

Server-side (chosen, as in opcviewer: the full-resolution points are on the server, the browser has only what it
streamed) vs. in the browser (only loaded levels of detail: results would depend on how far you zoomed).
