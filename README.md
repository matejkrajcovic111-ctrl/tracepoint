# tracepoint

**Vectorize point clouds as a team.** tracepoint is a self-hosted server for surveying offices: a master collects
drone and SLAM scans into a project, splits the site into work areas, and each person draws their part in a web
browser, with point snapping and AutoCAD-style layers and commands. The result exports to DXF and TXT.

Everything runs on one machine in your own network: no cloud service, no accounts outside your office.

## Features

- **Projects that grow.** Add scans (LAS, LAZ) and work areas at any time. Scans are converted to a streamed,
  Brotli-compressed octree, so clouds of hundreds of millions of points open in seconds.
- **Work areas.** A master draws areas and assigns them. Workers see and edit only their area's cloud, photos and
  drawing; masters watch everyone's drawing live.
- **CAD on the cloud.** Points, lines, 3D polylines, circles. Snap to cloud points with height averaging, lock the
  height or a plane, draw perpendicular, type lengths. Trim, extend, break, join, offset, move, copy, rotate and more.
- **Layers** like AutoCAD's: project layers, a layer library, personal layers. Undo, redo and a recoverable bin.
- **Import and export.** DXF (2D or 3D) and TXT coordinates; DXF layer templates; the cloud itself as LAS or LAZ.
- **Cloud tools.** Clipping box, polygon and noise cleaning, ground classification (optional AI model), denser
  display, scan photos in the 3D view, cadastre parcels (Slovakia).
- **Who drew what.** Every change is recorded with its author and time.
- **Secure by default.** HTTPS with the server's own certificate authority, sessions in HttpOnly cookies, scrypt
  passwords, a sandboxed system service.

The interface is in Slovak and English.

## Install

On an Ubuntu 22.04 or 24.04 server (x86_64):

```bash
sudo apt-get install -y git
git clone https://github.com/matejkrajcovic111-ctrl/tracepoint.git
sudo bash tracepoint/install.sh
```

The installer sets up Node.js, PotreeConverter and a systemd service, then prints the address and a one-time setup
code for the first master account. Requirements, settings, HTTPS, backups and updates:
[docs/INSTALL.md](docs/INSTALL.md).

## Documentation

| | |
|---|---|
| [User guide](docs/guide/en.md) ([slovensky](docs/guide/sk.md)) | Using the app; also built into it (Guide, on the start page) |
| [Install and run](docs/INSTALL.md) | For the person who runs the server |
| [Architecture](docs/ARCHITECTURE.md) | How the server and the web app are put together |
| [Decisions](docs/DECISIONS.md) | Why things are the way they are |
| [Development](docs/DEVELOPMENT.md) | Running the tests, a development server, contributing |
| [Changelog](CHANGELOG.md) | What changed in each version |

## Built with

Node.js and Express, SQLite (`node:sqlite`), [three.js](https://threejs.org),
[potree-core](https://github.com/tentone/potree-core), [PotreeConverter](https://github.com/potree/PotreeConverter),
[dockview](https://dockview.dev) and [Lucide](https://lucide.dev) icons. It grew out of
[opcviewer](https://github.com/matejkrajcovic111-ctrl/opcviewer).

## Licence

[AGPL-3.0-or-later](LICENSE). If you run a modified tracepoint for others, you must offer them its source.
