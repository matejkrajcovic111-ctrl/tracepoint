# Simpler interface, with the classic one a switch away

Owner's choice of 2026-12-08 from the UI review (items 1, 2, 4, 5, 6, 7, 9, 10). Branch `ui-simple` on `drawing-tools`.

## Why

The owner gets around fine, but someone new meets many panels at once, unlabelled icons, cryptic codes and piled-up
labels. The new look should be calmer for newcomers. If the owner dislikes it, the interface in use today must come
back exactly, with one switch.

## Goals

- **Classic interface switch** (user menu, saved per user, applies at once by reloading the page): today's interface,
  unchanged: its own saved panel layout, no tool labels, tall command line, flat Display panel, labels as now, no
  tour, AutoCAD codes in the status bar. The new interface is the default for everyone, the owner included; the
  owner's current panel layout stays stored for Classic.
- **1 Fewer panels at the start.** New default layout: left Project (masters) and Layers + Areas (tabs), right
  Properties + Tool (tabs). Display and CAD settings start closed and open from the View menu (where they reopen in
  their usual column). The new interface keeps its own saved layout; "Reset panel layout" resets the one in use.
- **2 Tool labels** under the main toolbar tools (select, pan, draw tools, measure); the rest stay icon-only.
- **4 One-line command bar**: the last message and the input, low; the history scrolls in it.
- **5 Display: basic and advanced.** Basic: points (shape, size mode, size), colour, parcels. Advanced (a fold,
  closed by default, remembered): smooth edges, shading, EDL, sky, quality.
- **6 Labels that don't pile up**: point labels and measurement tags whose box on screen would overlap one already
  shown (nearer to the camera wins) are hidden; zooming in shows them.
- **7 Helpful empty Properties**: with nothing selected, how to select (click, Shift, box, Esc) and the drawing's
  object counts.
- **9 First-run tour**: four short steps (moving the 3D view, the drawing tools, snaps in the status bar, panels and
  the guide), Next / Skip, once per user; Help → "Show the tour again".
- **10 Language**: in the Slovak new interface the status-bar chips show Slovak short names (the AutoCAD code stays in
  the hover text); "Eye-Dome Lighting" gets a Slovak name. (All other texts are already translated.)

## Non-goals

No change to drawing, data or server. Status-bar snap grouping (item 3), the layer filter (8) and other ideas were not
chosen.

## Approaches

- One switch for everything vs. a switch per change: **one switch** (owner: "back to what's in use now").
- Switching live vs. reloading: **reload** (the layout, toolbar and panels are built once at start; a reload is
  reliable and takes a second).

## Left to the builder

Exact Slovak short names, label overlap test (screen boxes), tour wording and look, counts shown in Properties.
