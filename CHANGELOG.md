# Changelog

All notable changes. Versions follow [semantic versioning](https://semver.org): a new major version may need a step
by hand when updating, and its notes say which.

## Unreleased

### Choosing scan photos
- Photos are chosen in two steps, the scan's images folder and then img_traj.csv, instead of one folder at any
  level. A browser lists every file under a chosen folder first; a job folder with tens of thousands of files
  (Lixel Studio's perspective views) could crash it.
- Before sending, the photos are checked against img_traj.csv and against the scan's extent (from the server, or the
  LAS/LAZ header when the scan is being added), so another scan's photos are refused.
- The Photos dialog lists the project's scans, each with its own choice of photos.

## 1.0.0 · 2026-12-01

The first public release.

### Projects and scans
- Master and worker accounts, first master created with a one-time setup code printed by the installer.
- Projects with scans (LAS/LAZ, several files per scan, drone / SLAM / terrestrial / other), uploaded in the
  background with progress, converted by PotreeConverter into a Brotli-compressed octree (about a quarter of the
  uncompressed size, the same points).
- Project pictures on the start page, drawn on the server from the clouds.
- Scan photos (the Lixel K1's fisheye cameras) shown where they were taken along the scanner's path, viewed in 3D.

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
- `install.sh` installs or updates the systemd service on Ubuntu 22.04 / 24.04 with pinned, checksum-verified Node.js
  and PotreeConverter, builds beside the running version and rolls back a version that does not start.
- HTTPS on by default with the server's own certificate authority, a one-click trust file for Windows, automatic
  certificate renewal when the address changes.
- Security: scrypt passwords (at least 10 characters), HttpOnly session cookies that end after 7 days unused, sign-in
  and password-change throttling, a Content-Security-Policy, a sandboxed service.
- User guide in English and Slovak, built into the app.
