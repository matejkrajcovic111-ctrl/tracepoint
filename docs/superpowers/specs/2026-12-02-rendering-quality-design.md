# Rendering quality: smooth edges and shading like 3Dsurvey

Date: 2026-12-02. Branch `rendering-quality`, deployed to live for the owner to judge; if rejected, live goes back to
the newest release (`sudo tracepoint-update`); if accepted, merged into a new version.

## Why

Points and lines look cleaner in 3Dsurvey. Its shaders (text inside 3Dsurvey.exe) and imports show why:
- it asks for multisampling (`QSurfaceFormat::setSamples`): smooth line and point edges; tracepoint draws with
  `antialias: false`, so its lines have pixel stair-steps;
- it shades every point by its normal: colour × √(1 − s·(1 − n_z²)), n_z the view-space normal's z (points are
  always front-facing), s a fixed strength; no EDL. tracepoint has no normals; EDL only outlines depth jumps.

## Goals

1. **Smooth edges** (Display setting, on by default): the 3D view with multisampling, potree-core's EDL buffer
   multisampled, lines with smooth ends (alpha to coverage). Changing it reloads the view.
2. **Shading** (Display setting, on by default where a scan has normals, strength slider): 3Dsurvey's formula on the
   per-point normal (absolute value: orientation-free). With shading on, EDL defaults off. Scans without normals look
   as before.
3. **Normals**: computed on the server before conversion (nearest neighbours, plane fit), stored as LAS extra bytes
   `NormalX/Y/Z` (int8), which PotreeConverter 2.1.2 keeps and potree-core reads as `normal` (both verified).
   One scan first as proof (time and size measured), then every new scan, and existing ones on Rebuild.

## Constraints

- No database migration on the branch (rollback to main must stay clean); scans with normals stay readable by main.
- One heavy job at a time on the server; the pre-deploy idle check applies.
- Exact 3Dsurvey strength unknown (not stored as a setting): default 0.8 like its other shading shader, adjustable;
  the owner's Shading on/off screenshot pair can measure it.

## Approaches

Server-computed normals (chosen) vs screen-space normals from the depth buffer (no server work, but noisy on sparse
points and not 3Dsurvey's look) vs 3Dsurvey's own normals (only in .3Dp projects, not in its LAS export: verified).
