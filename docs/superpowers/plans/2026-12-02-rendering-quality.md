# Rendering Quality Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Smooth edges (multisampling), per-point normal shading like 3Dsurvey, and server-computed normals.

**Architecture:** WebGLRenderer with `antialias` from the saved display settings; potree-core's EDL target gets
`samples`; LineMaterials `alphaToCoverage`. Shading: a vertex-shader patch (shaderfix.ts) multiplying the colour by
√(1 − s·(1 − n_z²)) when the geometry has `normal`. Normals: a Python step (numpy + scipy cKDTree, chunked) writing
int8 `NormalX/Y/Z` extra bytes before PotreeConverter.

**Spec:** `docs/superpowers/specs/2026-12-02-rendering-quality-design.md`

## Global Constraints

- No DB migration. Scans with normals readable by main. Display settings stay per user in the browser.
- Texts en + sk; `npm test`, `npm run typecheck`, `npm run build` before each commit; no Claude credit in commits.
- Deploy the branch to live with `sudo TP_VERSION=rendering-quality tracepoint-update` after the idle check.

## Review Focus

1. Settings saved by main (no `smoothEdges`/`shading` keys) load with the new defaults.
2. A scan without normals with shading on: unchanged colours (shader must not read a missing attribute).
3. Multisampled EDL target on a GPU without float colour buffers: falls back, no black view.
4. Normals step on a scan larger than RAM: chunked, never all points in memory at once.
5. Rollback: main loads a scan converted with NormalX/Y/Z (extra attribute ignored).

### Task 1: Smooth edges
- [ ] display.ts: `smoothEdges: boolean` (default true) in DisplaySettings, normalizeDisplay; test.
- [ ] PointView: `antialias` from `ViewerOptions.smoothEdges`; EDL target `samples = 4` when on; workspace passes the
  saved setting; Display panel toggle reloads the page.
- [ ] CAD LineMaterials `alphaToCoverage = smoothEdges`.
- [ ] Commit, deploy branch to live.

### Task 2: Shading in the viewer
- [ ] display.ts: `shading: boolean` (default true), `shadeStrength` (0…1, default 0.8); tests.
- [ ] shaderfix.ts: when `normal` is declared, `tpShade` uniform; colour × sqrt(1 − s(1 − n_z²)) with n = normalize of
  the view-space normal, abs(z); upstream test on the installed shader.
- [ ] PointView: per scan, shade only if its attributes include NormalX/Y/Z; EDL off by default while shading.
- [ ] Display panel: Shading toggle + strength.

### Task 3: Normals on the server
- [ ] `server/python/normals.py`: LAS/LAZ in → same plus int8 NormalX/Y/Z extra bytes, chunked by tiles with a
  margin; k = 16 neighbours, plane fit (smallest eigenvector). Test on a small synthetic plane and sphere.
- [ ] Proof: run on the smallest live scan's source, rebuild it, measure time and size; owner compares.
- [ ] convert.js: the step before PotreeConverter when TP_PYTHON has scipy; installer adds scipy.
