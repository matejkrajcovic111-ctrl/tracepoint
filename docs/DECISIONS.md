# Decisions

Each entry: date, decision, why. Newest at the bottom; an entry that replaces an earlier one says so. Entries are
numbered, and other entries and code comments refer to them by number.

1. **2026-11-26 · New app next to opcviewer, reusing its proven parts**. opcviewer is a
   public client-sharing viewer with byte-identical pages and ES5 scripts; tracepoint is a signed-in team CAD
   app. Mixing them would make both worse. The conversion pipeline and measuring knowledge are reused (the Potree
   loader patch was too, until decision 16).
2. **2026-11-26 · DXF only, no DWG**. DWG is a closed format; empty DXF templates carry the layer table.
3. **2026-11-26 · No coordinate transformation**. TXT and DXF use the coordinates of the uploaded clouds,
   negative S-JTSK stays negative.
4. **2026-11-26 · Separate point cloud per work area** (*superseded by 36*). Purpose is focus and no overlapping work, not
   secrecy. The master sees the full project and everyone's drawing live.
5. **2026-11-26 · Area rebuild is started by the master** (*superseded by 36*). A new overlapping scan flags the area as
   *needs rebuilding*; nothing changes under a worker's hands by itself. Drawing is stored apart from the cloud and
   survives rebuilds.
6. **2026-11-26 · Layers: project defaults plus personal layers**. A worker's own layers are visible only
   to them and the master.
7. **2026-11-26 · Runs on one Ubuntu server in the local network, used through a browser.**
8. **2026-11-26 · Area clouds are cut with laspy, not PDAL.** (*superseded by 36*) PDAL is not packaged for Ubuntu 24.04; laspy + lazrs
   (BSD/MIT, pip) read and write LAS/LAZ in chunks and are enough for a polygon crop.
9. **2026-11-26 · Licence AGPL-3.0-or-later**, as opcviewer, whose code is reused.
10. **2026-11-26 · Dockable panels with dockview** (the point cloud is the main thing; panels can be closed,
    opened, resized and moved). dockview (MIT, no framework) gives docking, tabs, floating and pop-out windows and a
    serialisable layout, saved per user (on the server since 26).
11. **2026-11-26 · One Node process serves app, API and point data; no Apache.** Every octree request must pass the
    sign-in and access check; on a LAN one process is enough.
12. **2026-11-26 · node:sqlite and scrypt instead of native add-ons** (better-sqlite3, bcrypt): nothing to compile
    on the server, both are in Node 24.
13. **2026-11-26 · dockview's stylesheet is extracted into the repo.** dockview-core 8.10's npm package ships its CSS
    only inside the UMD bundle; `tools/extract-dockview-css.mjs` copies it, and CI checks it matches the installed
    version.
14. **2026-11-26 · Own navigation instead of Potree's controls**: left drag orbits around the point under the cursor,
    middle drag pans, wheel zooms towards the cursor (3Dsurvey/AutoCAD habit; right click stays free to finish
    lines). The renderer only draws and picks.
15. **2026-11-26 · PotreeConverter needs `libtbb12`**, which a minimal Ubuntu server lacks; the installer installs
    it (as opcviewer's does).
16. **2026-11-26 · potree-core instead of Potree 1.8**. The point clouds stream through potree-core
    (MIT, npm, maintained) in tracepoint's own three.js scene, so CAD lines, snaps and Q-Lock live in the same scene
    and depth buffer as the points, with current three.js. Replaces the global Potree 1.8 scripts, its loader patch,
    `tools/prepare-potree.sh` and the `/potree` route; servers no longer need Potree files besides PotreeConverter.
    The scene is rendered relative to the project origin (S-JTSK needs float64). Octree requests go through a
    same-origin fetch, so the sign-in check still guards every byte.
17. **2026-11-26 · Point picking on the CPU.** potree-core 2.0.17's GPU picker sets the scissor the way older
    three.js expected; with three 0.187 it missed about two thirds of visible points once several scans overlap.
    `viewer/pick.ts` projects the points of the loaded nodes on the cursor ray instead: every visible point hits, in
    under 2 ms, and the same code will serve the Point snap and Q-Lock.
18. **2026-11-26 · Display settings are per user** (kept in the browser at first; on the server since 26). Shape, size,
    budget, EDL and colour are viewing preferences, not project data; a stronger PC can run a bigger budget.
    Default round points.
19. **2026-11-26 · Colour modes patched into potree-core's shader.** potree-core 2.0.17 always colours
    PotreeConverter 2 data from RGB. `viewer/shaderfix.ts` rewrites that branch on every shader rebuild; a test runs
    it on the installed potree-core shader, so an upgrade that changes the shader fails CI instead of silently
    losing the fix.
20. **2026-11-26 · Disk: each work area keeps its own cut of the cloud.** (*superseded by 36*) A project needs roughly twice its raw
    scan size plus octrees; INSTALL.md gives the sizing. On a virtual machine, automatic checkpoints are best off:
    they block disk resizing and grow on the host disk.
21. **2026-11-26 · Conversion needs RAM: swap on the server, clear failure message.** A 5 GB SLAM LAS
    (149 M points) made PotreeConverter grow past a 4 GB test machine's memory and the kernel killed it. Swap fixes it; a killed converter is reported as "ran out of memory" and its partial output is deleted (the upload stays
    for Retry). The installer warns below 8 GB of RAM and swap together; INSTALL.md shows how to add a swap file.
22. **2026-11-26 · Cleaning rebuilds the scan from its own octree** (cut and crop the cloud for good). The octree is read back into a lossless LAS and reconverted, so cleaning needs no copy of the original
    upload (uploads are deleted after conversion) and works the same on rebuilt scans. Each scan is hidden while it
    rebuilds; the previous octree goes to the trash. The box is the viewer's clipping box, so what the master sees
    cut is exactly what is kept.
23. **2026-11-26 · Records outside a scan's extent are dropped when cleaning.** Reading back the 149 M point SLAM
    scan found 426 records hundreds of km away in two octree nodes, written that way by PotreeConverter 2.1 (the
    reader was checked for short reads). The scan's `metadata.json` extent excludes them; keeping them would make
    the rebuilt scan's extent, and its octree, huge. The count is written to the conversion log.
24. **2026-11-26 · Trash emptied after 10 minutes** (*superseded by 29*). Deleted projects and scans and the octrees a cleaning
    replaces are big; keeping them filled the disk. They stayed 10 minutes (a setting since removed) for a quick rescue by
    hand on the server, then go. This replaces "nothing is lost by a wrong click": delete dialogs say so.
25. **2026-11-26 · Scan RGB shown as stored.** potree-core's default colour encodings (input sRGB, output linear)
    applied the linear → sRGB curve to colours that already are sRGB, which washed them out. The input encoding is
    now linear, so RGB passes unchanged; the brightness slider is applied on top.
26. **2026-11-26 · Settings follow the user, on the server**. Replaces the browser storage of 10 and 18.
    Layout, display, theme and language are per user in the database, written shortly after each change.
27. **2026-11-26 · Project members before work areas** (assigned from the project's menu; *the cut cloud part is
    superseded by 36*). A
    member worker sees the project but no whole scans; work areas add their area's cut cloud. Keeps the rule that
    workers only ever receive their own area's points.
28. **2026-11-26 · Uploads in the background, per browser tab.** The upload is one HTTP request from the tab that
    started it; it shows in the Project panel and survives closing the dialog, not closing the tab (the tab warns).
    Resumable uploads across reloads would need chunked uploads; not needed yet.
29. **2026-11-26 · A bin with restore, 7 days**. Replaces 24. Deleted projects, scans and the octrees a
    cleaning replaced are listed in a bin on the projects page (masters only), can be put back or deleted for good,
    and go by themselves after the retention set in the bin (default 7 days, TP_TRASH_DAYS). A scan whose project is
    in the bin comes back only together with the project.
30. **2026-11-26 · Point numbers per person**. Each person numbers points in their own block (10001…,
    20001…), so the final drawing shows who measured what. The next number is the person's highest live number + 1.
31. **2026-11-26 · Layer library**. Every imported DXF layer table is kept as a set; a master can add a
    set to another project instead of importing the DXF again. Adding skips layers the project already has (by
    name, any case).
32. **2026-11-26 · Undo on the server, per user.** Each change is an operation with the state before and after;
    undo/redo take the person's own latest one and refuse when someone else changed the object since. Survives a
    reload and works across PCs.
33. **2026-11-26 · CAD drawn after the clouds.** potree-core's Eye-Dome Lighting pass draws the clouds over
    whatever the main scene drew first, so the drawing has its own scene rendered afterwards, without depth test:
    lines and points are never hidden by points.
34. **2026-11-26 · DXF R12 in Windows-1250** (*superseded by 35*). The export is AutoCAD R12 ASCII DXF (no handles; every AutoCAD and
    most CAD tools read it) with `$DWGCODEPAGE ANSI_1250`, so Slovak letters in layer names survive. Coordinates
    are written as in the scans; the TXT uses Y = −x, X = −y.
35. **2026-11-26 · DXF export as AutoCAD 2000 (AC1015)** (found in an AutoCAD test). AutoCAD refused the R12 export:
    "Improper table entry name 003_SRAFA STAVBA" — R12 allows only A–Z 0–9 $ - _ in names, and renaming layers
    would break the match with an existing layer template. R2000 takes the names as they are. Its fixed part
    (tables, blocks, layouts, dictionaries) is generated once with ezdxf (`tools/make-dxf-template.py`) and
    committed; the server adds layers, linetypes and entities with new handles. Still Windows-1250. Every change
    to the writer is checked by reading the output back with ezdxf's strict reader and audit.
36. **2026-12-02 · Work areas hide instead of cut** (owner's decision). Cutting a cloud per area took too long. An
    area is now a plan polygon the viewer applies as a permanent 'keep' deletion: the worker opens the project's
    scans that touch the area and everything outside its outline is hidden and never picked. An area is ready at
    once and follows new, cleaned and deleted scans by itself. The owner accepts that a worker's browser receives
    those whole scans ("i dont mind if workers get all of the data in the background"); what must hold is that
    workers draw only in their area and never see others' work, which the server enforces as before. Areas have at
    most 200 corners (the shader's row). Drawing an area works like polygon cleaning and snaps exactly to the corners
    and edges of the other areas. The old cut clouds are deleted on the first start.
