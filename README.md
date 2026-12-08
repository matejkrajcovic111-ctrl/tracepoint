# tracepoint

**Vectorize point clouds as a team.** tracepoint is a self-hosted server for surveying offices. A master collects
drone and SLAM scans into a project and splits the site into work areas; each person opens their area in a web
browser and draws it, snapping to the cloud, with AutoCAD-style layers and commands. The finished drawing exports to
DXF and TXT for the CAD program you already use.

![tracepoint with a village street in the middle: layers and scans on the left, drawing and display settings on the right, the command line below](docs/images/workspace.jpg)

## Why

Turning a scan into a survey drawing is slow, careful work, and on a large site it is too much for one person. The
usual way to share it — copying multi-gigabyte clouds to every workstation and merging DWG files at the end — wastes
disk, time and patience, and nobody sees the whole picture until the end.

tracepoint keeps the clouds and the drawing in one place, on a server in your office:

- **Nothing to install on the workstations.** A browser is enough: it streams only the part of the cloud in view,
  so even scans of hundreds of millions of points open in seconds.
- **No merging.** Everyone draws into the same project. Each person works in their own area, and the master watches
  the whole drawing grow, live.
- **Your data stays yours.** No cloud service and no outside accounts: the server runs in your own network. Only
  the optional extras reach out: the Google Maps window gets the location you look at, and the cadastre layer
  asks the cadastre's map service for parcels around the clouds.

## How it works

1. **Install** it once on an Ubuntu server or virtual machine, with one script.
2. **Add scans.** The master uploads LAS/LAZ files (and, from a Lixel K1, its 360° photos). The server converts
   each into a compressed octree, a quarter of the original size, that browsers stream in pieces.
3. **Split the work.** The master draws work areas over the site and assigns them to people. An area is ready at once:
   its view shows the project's scans with everything outside it hidden, new scans included.
4. **Draw.** Workers open their area and draw points, lines and polylines on the cloud, with point snapping, height
   locks and the usual modify commands. Every change is saved on the server at once.
5. **Export.** DXF (2D or 3D) and TXT, by layer or for the selection, in the national grid coordinates of the scans.

## Screenshots

| | |
|---|---|
| ![A whole village from drone and SLAM scans, about a billion points](docs/images/overview.jpg) | ![Building footprints, road edges and numbered points drawn on the cloud, with the selected object's properties](docs/images/drawing.jpg) |
| **The whole site** in one view: drone and SLAM scans together, about a billion points. | **Drawing** in the top view: footprints, road edges, coded points, and the selected object's properties. |
| ![A 360° photo laid over the point cloud](docs/images/photo.jpg) | ![The cloud coloured by height, with Eye-Dome Lighting](docs/images/display.jpg) |
| **Scan photos** laid over the cloud where they were taken; the orange balls are the next photo spots. | **Display**: colour by RGB, height, intensity or class, with Eye-Dome Lighting. |

## Features

**Point clouds**
- LAS and LAZ upload in the background, with progress; several files per scan; drone, SLAM and terrestrial scans
  together in one project.
- Conversion with PotreeConverter into a Brotli-compressed octree (lossless, about a quarter of the LAS size).
- Display by RGB, height, intensity, classification, scan or time; point size and shape, Eye-Dome Lighting,
  brightness; a clipping box; a top view locked straight down, north up.
- Cleaning for good: keep or remove inside a box or polygon, noise removal with a preview and undo, automatic
  cleaning of new uploads. Ground classification, and an optional AI classifier that runs on a separate GPU computer.
- Point cloud export to LAS or LAZ: chosen scans, the clipping box or a work area, chosen classes.

**Drawing**
- Points (with codes and per-person numbering), lines, 3D polylines and circles.
- Snapping to cloud points with height averaging, endpoints, midpoints, centres, perpendiculars and intersections;
  height lock (Q), plane lock, orthogonal mode (F8), typed lengths, measuring.
- Selection with grips and a properties panel; trim, extend, break, split, join, explode, move, copy, rotate, offset.
- Layers like AutoCAD's: project layers, a layer library, DXF layer templates, personal layers.
- Undo and redo saved on the server; a bin with restore; the history of every object, with who drew and changed it.

**Team**
- Master and worker accounts. Workers see only the projects they are added to and only their own work areas — the
  cloud, the photos and the drawing — and the server enforces it.
- Live: masters see everyone's drawing as it happens, coloured by author if they like.
- Settings follow the person: layout, display and language are stored with the account, not the PC.

**Server**
- One script installs or updates everything (Node.js, PotreeConverter, a systemd service) and rolls back a version
  that does not start.
- HTTPS by default with the server's own certificate authority and a one-click trust file for Windows; no domain
  needed. The certificate renews itself when the server's address changes.
- Scrypt passwords, HttpOnly session cookies, sign-in throttling, a Content-Security-Policy and a sandboxed service.

The interface is in English and Slovak. Coordinates are kept as national-grid values (tested with the Slovak
S-JTSK); the cadastre parcel overlay is for Slovakia.

## Requirements

- A 64-bit Intel/AMD server or virtual machine with **Linux, systemd and glibc 2.28 or newer** (Debian, Ubuntu,
  Fedora, RHEL / Rocky / Alma, openSUSE, Arch, …; see [docs/INSTALL.md](docs/INSTALL.md)), **8 GB of RAM and swap together** or more,
  and disk space of about half your scans' uncompressed size.
- Your own network or a VPN; tracepoint is not meant to face the open internet.
- On the workstations: a current web browser with WebGL 2 (Chrome, Edge and Brave are what it is used with).

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/matejkrajcovic111-ctrl/tracepoint/main/get.sh | sudo bash
```

The installer prints the address and a one-time setup code for the first master account. To update later:

```bash
sudo tracepoint-update
```

Settings, HTTPS, backups, moving to another server and troubleshooting: [docs/INSTALL.md](docs/INSTALL.md).

## How it is built

```mermaid
flowchart LR
    B[Browser<br/>three.js + potree-core] -- "HTTPS: API and point data" --> N[tracepoint server<br/>Node.js + Express]
    B -- "WebSocket: live drawing" --> N
    N --- DB[(SQLite<br/>projects, drawing, history)]
    N -- "converts uploads" --> PC[PotreeConverter]
    PC --> O[(octrees, Brotli)]
    N -- "streams, signed-in only" --> O
```

One Node.js process serves the web app, the API and the point data; every request for points passes the sign-in
and access check. The browser decodes the compressed octree in a worker and renders it relative to the project
origin, so national-grid coordinates keep their millimetres. More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Documentation

| | |
|---|---|
| [User guide](docs/guide/en.md) ([slovensky](docs/guide/sk.md)) | Using the app; also built into it (Guide, on the start page) |
| [Install and run](docs/INSTALL.md) | For the person who runs the server |
| [Architecture](docs/ARCHITECTURE.md) | How the server and the web app are put together |
| [Decisions](docs/DECISIONS.md) | Why things are the way they are |
| [Development](docs/DEVELOPMENT.md) | Running the tests, a development server, contributing |
| [Changelog](CHANGELOG.md) | What changed in each version |
| [Security](SECURITY.md) | Reporting a vulnerability |

## Built with

Node.js and Express, SQLite (`node:sqlite`), [three.js](https://threejs.org),
[potree-core](https://github.com/tentone/potree-core), [PotreeConverter](https://github.com/potree/PotreeConverter),
[dockview](https://dockview.dev) and [Lucide](https://lucide.dev) icons. It grew out of
[opcviewer](https://github.com/matejkrajcovic111-ctrl/opcviewer).

## Licence

[AGPL-3.0-or-later](LICENSE). If you run a modified tracepoint for others, you must offer them its source.
