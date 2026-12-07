# Simpler interface Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** a calmer default interface for newcomers, with today's interface back behind one "Classic interface" switch.

**Architecture:** one per-user pref `ui-classic` read once at start (`uimode.ts`); every change below asks
`classic()` and keeps today's behaviour when it is true. Pure parts (layout columns, label overlap, chip names) are
import-free and tested with `node --test`; DOM wiring is checked live.

**Tech Stack:** TypeScript, dockview, three.js, node:test.

**Spec:** docs/superpowers/specs/2026-12-08-simpler-ui-design.md

## Global Constraints

- Classic = exactly today's interface: today's saved layout pref (`layout`), no tool labels, command height 110,
  flat Display panel, labels as now, no tour, AutoCAD chip codes.
- Every new text in en and sk. No change to drawing data or the server.
- No Co-Authored-By line in commits (owner's rule).

## Review Focus

1. An owner who switches to Classic gets their own saved layout back, untouched by the new interface.
2. Reset panel layout resets only the layout of the interface in use.
3. Label declutter: the nearest label always shows; no flicker from re-choosing (only on the existing 250 ms pick).
4. Tour never shows in Classic, never twice, and never blocks typing in the command bar.
5. Workers (no Project/Areas panels) get a valid new layout.

---

### Task 1: The switch and the layouts
**Files:** create `web/src/uimode.ts`; modify `web/src/docklayout.ts`, `web/src/workspace.ts`, `web/src/menu.ts` (user menu), `web/src/texts.ts`; test `web/test/docklayout.test.ts`, `web/test/uimode.test.ts`.
- [ ] Test: `defaultColumns(isMaster, false)` (new) → left `[['project'], ['layers','areas']]`, right `[['properties','tool']]` for masters; workers left `[['layers']]`; `defaultColumns(m, true)` = today's columns. `columnOf('display', m, false)` → right column (reopened under Properties). `layoutPrefKey(classic)` → `'layout'` / `'layout-simple'`.
- [ ] Implement; workspace uses the key and the mode; Display and CAD start closed in the new interface; user menu item "Classic interface" (checkbox state) → `setPref('ui-classic', v)` then reload.

### Task 2: Tool labels and one-line command bar
**Files:** `web/src/workspace.ts`, `web/src/styles/app.css`.
- [ ] New interface: label under select, pan, draw tools, measure (texts that exist: `cad.tool.*` etc.); class `labelled` on the toolbar; command panel `initialHeight` 58 (classic 110); log shows the last lines, scrolls.

### Task 3: Display basic / advanced
**Files:** `web/src/panels/display.ts`, texts.
- [ ] New interface: sections Points, Colour, Parcels, then a fold "Advanced" (closed, remembered in pref `display-advanced`) holding smooth edges, Shading, EDL, Sky, Quality. Classic unchanged.

### Task 4: Labels that don't pile up
**Files:** create `web/src/cad/declutter.ts`; modify `web/src/cad/render.ts`; test `web/test/declutter.test.ts`.
- [ ] Test: `declutter(boxes)` (boxes in priority order, `{x0,y0,x1,y1}|null`) → `boolean[]`: the first always kept, an overlapping later one dropped, a touching-free one kept, nulls dropped.
- [ ] Implement (grid of cells for speed); render.ts applies it to point labels and measurement tags each frame in the new interface (label box from text lines × label size).

### Task 5: Empty Properties
**Files:** `web/src/panels/properties.ts`, `web/src/workspace.ts`, texts.
- [ ] New interface, nothing selected: hints (click, Shift+click, drag a box, Esc) and the drawing's counts (points, lines, polylines, circles).

### Task 6: First-run tour
**Files:** create `web/src/tour.ts`; modify `web/src/workspace.ts`, `web/src/menu.ts`, css, texts.
- [ ] Four steps, card near its target (3D view, toolbar, status bar, panels), Next / Skip / Done; pref `tour-done` set on finish or skip; Help → "Show the tour again"; never in Classic.

### Task 7: Language
**Files:** `web/src/cad/aids.ts`, texts; test `web/test/aids.test.ts` (chip names).
- [ ] `chipLabel(kind, classic, lang)`: classic or English → codes; Slovak new → BOD, KON, STR, STRED, BLÍZ, KOLM, PRIES, Q-ZÁMOK, ORTO, HRÚBKA; hover keeps the code. sk `display.edl` → "Tieňovanie hrán (EDL)".

### Task 8: Try on live
- [ ] Idle check, deploy branch, screenshot both interfaces, owner tries.
