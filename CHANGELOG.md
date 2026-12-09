# Changelog

All notable changes. Versions follow [semantic versioning](https://semver.org): a new major version may need a step
by hand when updating, and its notes say which.

## 1.3.0 · 2026-12-09

### Installer

- **No setup code any more**: a new installation asks for the master account (user name, name, password typed
  twice and not shown) and makes it, so the browser opens straight to the sign-in. Without a terminal, with
  `TP_ASK=0` or when skipped with Ctrl+C, the setup code is shown as before.
- **A new look** for installing and updating (`tracepoint-update`): an animated logo, every step with a ✔ and its
  time, a spinner and timer on the running step, a progress bar, and a summary card at the end; an update shows the
  versions it goes from and to. What the commands print goes to `/var/log/tracepoint-install.log`, and its last lines
  are shown when a step fails. `TP_PLAIN=1` or `NO_COLOR` gives plain text, as does running without a terminal.

## 1.2.0 · 2026-12-08

### Interface

- **Simpler interface** by default: the main tools named under their icons, the command line as one bar under the
  3D view, the Point cloud panel with the everyday settings (the rest under Advanced), Properties with nothing
  selected says how to select and what the drawing holds, and labels that would cover one already shown are left
  out (zoom in to see them). A four-step tour the first time (View → Show the tour again). **View → Classic
  interface** brings back the previous layout exactly; each interface keeps its own layout and toolbars.
- The Import dialog no longer opens the file picker by itself.

### Calculations

- **Volume** (`VOL`) and **Area** (`AA`) in the new Calculations menu: click an outline over the scans shown; the
  server gives the volume above / below a base plane through the corners and the net, tonnes from a density, or the
  plan and surface area and perimeter. Nothing is added to the drawing.
- **Comments and tasks pinned in 3D** (`KOM`): a comment or a task (assigned, ticked done) at a point, pins in the 3D
  view and a Comments panel (all / open tasks / my tasks). Everyone in the project sees changes at once; workers
  only those inside their own work areas.

### Drawing

- **Intersection** (`IN`): click two lines, a point at their crossing in plan, also on their extensions.
- Snapping to the nearest point on a line (NEA) is where the cross is, also in perspective and for lines running
  past the camera; the cursor never picks hidden classes and, among the points on top, the one nearest the cross.
- **Lineweights** in the 3D view (LWT switch in the status bar, off by default).
- The Line tool is gone (Polyline draws lines) and so is Points on vertices (BV; the option while drawing polylines
  stays); codes go only on single points. The 2D DXF joins lines and polylines that meet end to end into one.
- Area editing: `Ctrl+Z` with nothing left to undo in the edit does nothing, areas that gain or lose drawing are
  announced, and restoring scans from the bin tells the workers of the areas they touch.

### Cadastre parcels

- Drawn on the ground: each corner on the scanned ground, straight between corners; shown within 30 / 100 / 250 /
  500 m of the scans (Display, 100 m by default).

### Coordinates

- **Positive S-JTSK** (X and Y without the minus sign) is turned negative everywhere: uploads while converting,
  photo indexes and TXT imports, and projects from before once at startup (drawing, history, areas, pending
  deletions, photos, scans). A project with positive coordinates no longer lands thousands of kilometres off.

### Opening a project

- Faster with many scans and photos: work-area blocks keep their materials across rebuilds, photo capture times
  sort with one shared collator (a 16 000-photo project: 50 ms → 3 ms), scan changes reach the panels once per frame.

### Speed: every core of whatever server it runs on

- **Ground classification** and the ground surface for Display → Height → from ground run on every core (as much
  as memory allows): on a 188-million-point scan on 14 cores, about 70 s instead of about 7 minutes. The classified
  scan goes to the converter as several LAS parts, like a cleaning.
- **Normals** (shading): planning the tiles, numbering the points and writing the result now also use every core
  (the result is written in several LAZ pieces side by side): a 67-million-point scan on 14 cores took 68 s instead
  of 87 s, with the same points and normals.
- **The viewer** loads with as many threads as the PC has (a decoder per core but one, up to 6 nodes at once instead
  of 3): zooming into a 67-million-point scan loaded in 5.6 s instead of 6.4 s on a 16-thread laptop.
- Heavy jobs (cleaning, noise removal, ground classification, normals) now also respect the limits of a container
  or service (Docker, Podman, LXC, systemd MemoryMax / CPUQuota; cgroup v1 and v2), not only the whole machine's,
  so they no longer start more workers than the limit allows and get stopped for lack of memory.

### Installer

- Runs on far more Linux servers: any 64-bit Intel/AMD system with systemd and glibc 2.28 or newer (Debian,
  Ubuntu, Fedora, RHEL / Rocky / Alma, openSUSE, Arch, …), with their own package manager for the few basics. The
  converter is a build of PotreeConverter 2.1.2 that runs on all of them, and Python comes in its own version (uv).
- A new installation asks: the port (3400, or the next free one when 3400 is taken), whether to show the Slovak
  cadastre's parcels, and, when the server has an NVIDIA graphics card, whether to run the AI classification on it
  (then a service of its own, `tracepoint-classify`). Enter takes the answer in brackets; without a terminal or with
  `TP_ASK=0` nothing is asked. Updates ask nothing and keep the answers.
- Fixed: on systems with OpenSSL 1.1.1 (Ubuntu 20.04, Debian 11, Rocky 8, …) the HTTPS certificate authority came
  out with an extension twice, so it was rejected and the installer reported that the service did not start. An
  update makes such an authority again; computers then trust the new one once (the app's /trust/ page).

## 1.1.0 · 2026-12-02

### Point cloud

- **Shading** like 3Dsurvey (Point cloud panel, on by default, with a strength): a surface gets darker the more it
  turns away from the view, so walls, kerbs and roof slopes stand out, also in RGB. It uses per-point normals.
- **Smooth edges** (Point cloud panel, on by default): smooth edges of lines and points. Changing it reloads the
  page; switch it off on a weak PC.

### Scans

- Every conversion (upload, cleaning, classification, Rebuild) first works out the points' normals; the Project panel
  shows "normals for shading" with the progress. Without enough free disk space a scan converts as before, without
  shading.
- Scans from before 1.1 get their normals once, in the background, one at a time and after any other work. They stay
  viewable; the Project panel shows "Ready · adding shading" with the progress, or "Ready · shading queued". A scan
  is only touched with enough free disk (about 80 bytes per point plus 2 GB). `TP_NORMALS_BACKFILL=0` in the
  settings turns this off.

### Server

- The normals use every core the server can spare: as many tiles at once as the free memory allows (1.5 GB is kept
  back for the rest), with smaller tiles where a scan is dense. A 269-million-point scan took about 6 minutes on 14
  cores.
- The installer adds scipy for the normals.
- Going back to 1.0.3 keeps every scan working; their normals are then ignored.

## 1.0.3 · 2026-12-02

### Point cloud

- Classes unticked in the Classification legend stay hidden in RGB and every other colour mode, so a classified
  cloud can be viewed in its real colours without, say, vehicles or pedestrians. The Display panel says how many
  classes are hidden and **Show all** brings them back. Scans that were never classified always show in full,
  also with "Never classified" unticked.

## 1.0.2 · 2026-12-02

### Work areas

- Masters edit an area's outline: the pencil in the Work areas panel shows corner handles and a + on every edge.
  Move a corner (a neighbour's corner on the same spot moves with it, so a shared border shifts and one area grows
  while the other shrinks), add or delete corners, or move the whole area. Each step is saved at once and can be
  undone with Ctrl+Z. Changes that would make areas overlap are refused.
- Drawing an area no longer touches after a change goes to the area now covering it, or to the whole project.
- Workers with a changed area open see the new outline at once.

## 1.0.1 · 2026-12-02

### Work areas
- An area is ready the moment it is saved: no cloud is cut any more. Its view shows the project's scans with
  everything outside the area hidden, through the full height, and follows new, cleaned and deleted scans by itself.
  Rebuild cloud and the cutting progress are gone. The old cut clouds are deleted on the first start, which frees
  their disk space.
- A worker's browser loads the scans their area touches; picking, snapping and measuring reach only the points
  inside the area.
- Workers draw only inside their own work area: the server refuses any object that reaches outside it (drawn, typed,
  moved, reshaped or imported), and drawing with no area open.
- Reset view (Ctrl+R) in an area view frames the area.
- Going back to 1.0.0 after this version needs Rebuild cloud on every area made meanwhile (1.0.1 deletes the cut
  clouds).
- Drawing an area works like Polygon cleaning: corners over the 3D view while it still turns and zooms. Corners snap
  exactly to the corners and edges of the other areas, in any view, so neighbours share their border. Areas have at
  most 200 corners.

## 1.0.0 · 2026-12-01

The first public release.

### Projects and scans
- Master and worker accounts, first master created with a one-time setup code printed by the installer.
- Projects with scans (LAS/LAZ, several files per scan, drone / SLAM / terrestrial / other), uploaded in the
  background with progress, converted by PotreeConverter into a Brotli-compressed octree (about a quarter of the
  uncompressed size, the same points).
- Project pictures on the start page, drawn on the server from the clouds.
- Scan photos (the Lixel K1's fisheye cameras) shown where they were taken along the scanner's path, viewed in 3D.
- Scan photos are chosen in two steps, the scan's images folder and then img_traj.csv (a browser lists every file of
  a chosen folder first, and a whole job folder can hold tens of thousands), with a bar while the browser reads the
  folder. Before anything is sent they are checked against img_traj.csv and against the scan's extent, so another
  scan's photos are refused.

### Work areas
- Masters draw work areas and assign them; each area gets its own cut of the cloud, rebuilt when new scans overlap.
- Workers see only their projects and open only their own areas, with the photos taken inside them; the server
  refuses them everything else.
- Masters see everyone's drawing live, coloured by author if they like.

### Drawing
- 3D view with three.js and potree-core, rendered relative to the project origin (national-grid coordinates stay
  float64 on the server), clipping box, top-view lock, display modes, brightness, Eye-Dome Lighting.
- Points (codes, numbering), lines, 3D polylines, circles; snapping to cloud points with height averaging, height
  lock, plane lock, perpendicular, typed lengths, measuring.
- Selection with grips and properties; trim, extend, break, split, join, explode, move, copy, rotate, offset.
- Project and personal layers, a layer library, DXF layer templates.
- Undo and redo saved on the server, a bin with restore, the history of every object with its authors.

### Import and export
- DXF import; DXF export in 3D or 2D; TXT import and export with a chosen separator.
- Point cloud export to LAS or LAZ: chosen scans, the clipping box or a work area, chosen classes.

### Cloud tools (masters)
- Keep or remove inside a box or polygon, noise cleaning with a preview and undo, automatic cleaning of new uploads.
- Ground classification; an optional AI classification service for a GPU computer (`tools/classify`).
- Denser display of thin scans; cadastre parcels (C-KN, Slovakia) laid on the ground.

### Server and installation
- One-line install (`curl -fsSL …/get.sh | sudo bash`) and `sudo tracepoint-update`: the newest release from the repository, built by `install.sh`.
- `install.sh` installs or updates the systemd service on Ubuntu 22.04 / 24.04 with pinned, checksum-verified Node.js
  and PotreeConverter, builds beside the running version and rolls back a version that does not start.
- HTTPS on by default with the server's own certificate authority, a one-click trust file for Windows, automatic
  certificate renewal when the address changes.
- Security: scrypt passwords (at least 10 characters), HttpOnly session cookies that end after 7 days unused, sign-in
  and password-change throttling, a Content-Security-Policy, a sandboxed service.
- User guide in English and Slovak, built into the app.
