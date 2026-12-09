# Install and run tracepoint

For the person who runs the server. Using the app: [guide/en.md](guide/en.md) (po slovensky: [guide/sk.md](guide/sk.md)).

## Requirements

- **A 64-bit Intel/AMD (x86_64) Linux server with systemd and glibc 2.28 or newer** (2018 or later). Tested with
  a full installation on Debian 12, Ubuntu 20.04, 22.04 and 24.04, Fedora 43, Rocky Linux 8 and 9,
  openSUSE Leap 15.6 and Arch Linux; their relatives (AlmaLinux, RHEL, Linux Mint, …) work the same way. The
  installer uses the system's package manager (apt, dnf, yum, zypper or pacman) only for small basics (curl, xz,
  openssl, …); Node.js, Python and the converter come in their own pinned versions. Not supported: ARM servers,
  Alpine and other systems without glibc or systemd. A virtual machine is fine.
- **Memory: 8 GB of RAM and swap together** or more. Viewing and drawing cost the server little; converting large
  scans is the heavy part (a 149 M point scan ran out of memory with 4 GB). An 8 GB swap file is a cheap way there:
  ```bash
  sudo fallocate -l 8G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
  ```
- **Disk: about half the size of your scans as uncompressed LAS** (LAZ is compressed itself: count about 3 × its
  size). Each scan is converted for the viewer, Brotli-compressed to about a quarter of the LAS (work areas
  need no space of their own). Leave room for the largest upload and its conversion on top.
- A free port for the app (3400, or the next free one the installer offers).
- Internet access while installing (system packages, Node.js, PotreeConverter, Python packages, npm packages).
- Only your own network or a VPN such as Tailscale. tracepoint is not made to be exposed to the open internet.

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/matejkrajcovic111-ctrl/tracepoint/main/get.sh | sudo bash
```

This gets the newest release into `/opt/tracepoint/src` (installing git if needed) and runs `install.sh` from
there. On a new installation it asks three questions (Enter takes the answer in brackets):

```
Port for tracepoint [3400]:
Show the Slovak cadastre's parcels (C-KN) around the clouds? It needs internet access from this server (y/n) [n]:
Install the AI classification on this server (NVIDIA card found; about 6 GB to download)? (y/n) [n]:
```

- **Port**: 3400 when it is free; when another program uses it, the installer says so and offers the next free
  port. Any free port from 1024 to 65535 can be typed.
- **Cadastre parcels**: the Slovak cadastre's C-KN parcels around the clouds (Display → Parcels), from ÚGKK SR's
  INSPIRE service. Off unless you say yes.
- **AI classification**: asked only when the server has an NVIDIA graphics card with a driver 525 or newer, 6 GB of
  graphics memory and 15 GB of free disk; otherwise the installer says why it is not offered. Off unless you say
  yes. Without it the AI runs on another computer with a graphics card instead (`tools/classify/README.md`).

Without a terminal (e.g. run by a script) or with `TP_ASK=0` nothing is asked: the next free port, no parcels and no
AI. An option given (below) is not asked either. Updates ask nothing and keep the answers. To read the script first, download it and run it with `sudo bash get.sh`. Installing from your own copy
works too: `git clone` the repository and run `sudo bash tracepoint/install.sh`.

In a terminal it shows each step with its time and a progress bar; what the commands themselves print goes to
`/var/log/tracepoint-install.log` (the end of it is shown when a step fails). `TP_PLAIN=1` or `NO_COLOR=1` gives
plain text, as does running it without a terminal.

At the end of a new installation it asks for the **master account**: user name, name and password (typed twice,
not shown). Then it prints:

```
tracepoint 1.3.0 is running
  Open        http://192.168.1.20:3400/
              HTTPS with this server's own certificate: it goes on to https://192.168.1.20:3400/.
              Each computer trusts the certificate once: open the address and follow the steps.
  Sign in as  admin
  Settings    /etc/tracepoint/tracepoint.env
  …
```

Open the address and sign in. The master then creates the other accounts in the app. Each computer first trusts
the server's certificate once (see *HTTPS* below).

Without a terminal, with `TP_ASK=0`, or when you skip the question with Ctrl+C, no account is made: the summary shows
a one-time **setup code** instead (also in `setup-code.txt` in the data folder). Open the address, enter the code
and create the master account there. Either way nobody else on the network can make the first account.

### Options

Put them in front of `bash`, e.g. `curl -fsSL … | sudo TP_PORT=8080 bash` (or `sudo TP_PORT=8080 bash install.sh`):

| Variable | Default | |
|---|---|---|
| `TP_PORT` | `3400` | Port of the web app (first install only; later change it in the settings file) |
| `TP_PREFIX` | `/opt/tracepoint` | App, Node.js and PotreeConverter |
| `TP_DATA` | `/var/lib/tracepoint` | Data: database, scans, uploads, bin |
| `TP_IMPORT_FROM` | – | Data folder of an existing tracepoint to bring along (see *Moving an existing installation*) |
| `TP_CLASSIFY` | asked (off) | `1` = the AI classification on this server, as the service `tracepoint-classify` (needs the NVIDIA card above; PyTorch, the model, about 6 GB); `0` = not here, removing it if it was. An update without it keeps it |
| `TP_ASK` | – | `0` = ask nothing (no master account either: a setup code instead); `1` = ask the cadastre and AI questions again on an update |
| `TP_PLAIN` | – | `1` = plain text instead of the logo, spinner and progress bar (also `NO_COLOR`) |
| `TP_CONVERTER_URL` | the release | Where to download the converter from (a copy of the release file, e.g. on a server without GitHub access; the checksum is still checked) |
| `TP_HTTPS` | `1` | `1` = HTTPS with the server's own certificate (see *HTTPS*); `0` = plain http. An update without it keeps the setting |
| `TP_PARCELS_WFS` | asked (off) | The cadastre parcels layer (Display → Parcels C-KN): the cadastre's WFS address; answering yes to the question uses ÚGKK SR's `https://inspirews.skgeodesy.sk/geoserver/cp/ows`. Empty switches it off; an update without it keeps the setting |

### What it installs

| Where | What | Owner |
|---|---|---|
| `/opt/tracepoint/app` | the app, built from your copy of the repository | root |
| `/opt/tracepoint/node` | Node.js 24 (official build, checksum verified) | root |
| `/opt/tracepoint/potreeconverter` | PotreeConverter 2.1.2, built to run on any x86_64 Linux with glibc 2.28 or newer (`tools/potreeconverter/build.sh`, a release of this repository; checksum verified) | root |
| `/opt/tracepoint/python`, `python-dist`, `uv` | Python 3.12 of its own (via uv, checksum verified) with laspy, lazrs and scipy (LAZ export, shading) | root |
| `/opt/tracepoint/classify` | only with the AI classification: Python 3.11, PyTorch, the model weights (checksum verified) | root |
| `/var/lib/tracepoint` | database, converted scans, uploads, bin | tracepoint |
| `/etc/tracepoint/tracepoint.env` | settings | root |
| `/etc/tracepoint/tls` | HTTPS: the server's certificate authority and certificate (the key readable by the service) | root |
| `tracepoint.service` | systemd service, starts at boot, restarts after a crash | – |
| `tracepoint-classify.service` | only with the AI classification: the classification service on 127.0.0.1:3500 | – |

The service runs as the `tracepoint` system user in a systemd sandbox: it can write only to the data folder, sees no
home folders or devices, cannot gain privileges and uses only IP and local sockets (`systemd-analyze security
tracepoint` shows the settings).

## Settings

`/etc/tracepoint/tracepoint.env`; after a change run `sudo systemctl restart tracepoint`.

| Setting | Default | |
|---|---|---|
| `TP_PORT` | `3400` | Port |
| `TP_HOST` | `0.0.0.0` | `0.0.0.0` = reachable from your network; `127.0.0.1` = this machine only |
| `TP_SESSION_DAYS` | `30` | How long a sign-in lasts |
| `TP_SESSION_IDLE_DAYS` | `7` | A sign-in unused this many days ends |
| `TP_MAX_UPLOAD_GB` | `100` | Largest single upload file |
| `TP_TRASH_DAYS` | `7` | How long the bin keeps deleted things on a new installation (masters change it in the bin) |
| `TP_PYTHON` | `python3` | Python with laspy and lazrs for the LAZ export (install.sh makes `/opt/tracepoint/python`) |
| `TP_PARCELS_WFS` | (empty: off) | The cadastre's WFS 2.0 address for C-KN parcels (INSPIRE layer `cp:CP.CadastralParcel`, answering in EPSG:5514), from ÚGKK SR's geoportal → INSPIRE download services; the server fetches 250 m tiles around the scans and keeps them a week |
| `TP_CLASSIFY_URL` | `http://127.0.0.1:3500` | The AI classification service (`tools/classify/`): on this server (`TP_CLASSIFY_LOCAL=1`) or an SSH tunnel from the computer with the graphics card |
| `TP_CLASSIFY_LOCAL` | `0` | Set by the installer: `1` = the AI classification runs on this server (change it with `TP_CLASSIFY`) |
| `TP_TLS_CERT`, `TP_TLS_KEY`, `TP_TLS_CA` | set by the installer | HTTPS: the server certificate, its key, and the authority offered to computers at `/trust/`; empty = plain http |
| `TP_SECURE_COOKIES` | empty | `1` only behind your own HTTPS reverse proxy (with `TP_TLS_*` it is on by itself) |
| `TP_HOME`, `TP_WEB_DIR`, `TP_POTREE_CONVERTER` | set by the installer | Data folder, web app, converter |

If a firewall is on, let your network in (the installer reminds you when it sees one): with ufw (Debian, Ubuntu)
`sudo ufw allow from 192.168.1.0/24 to any port 3400`; with firewalld (Fedora, RHEL, Rocky, openSUSE)
`sudo firewall-cmd --permanent --add-port=3400/tcp && sudo firewall-cmd --reload`. On systems with SELinux enforcing
(Fedora, RHEL, Rocky) tracepoint runs as an ordinary service; this was not tested with SELinux on.

## HTTPS

tracepoint serves HTTPS itself, with no domain, DNS server or reverse proxy. The installer makes the server's own
certificate authority (once, valid 10 years) and a certificate for the server's addresses, its name, `<name>.local`
and `localhost`, signed by it (about 2 years). The server keeps it right by itself: before each start and every 15 minutes
(`tracepoint-tls.timer`, `tools/tls-renew.sh`) it makes a new one when the server's addresses changed (a new IP,
another network) or the certificate ends within 30 days. The running app takes it without a restart, and the
authority stays, so computers never need to trust anything again. After a move to another network allow up to 15
minutes, or run `sudo systemctl start tracepoint-tls`.

The same port answers plain http too: `http://<server>:3400/` stays the address to give people. That page goes on
to https by itself once the computer trusts the certificate; until then it shows the one-time step:

- **Windows**: download `trust-tracepoint.cmd` there and run it. Windows asks whether to install the certificate:
  **Yes**. It is for the current Windows user, so no admin rights are needed. Then restart the browser. Chrome and
  Edge use this certificate store.
- **Other systems and browsers**: download `tracepoint-ca.crt` there and add it to the trusted root certificates.
  Firefox may keep its own list (Settings → Privacy & Security → Certificates → View Certificates → Authorities →
  Import).

HTTPS lets the browser keep `Esc` for the app in full screen and offer *install as an app* (own window, no browser
bars), and it encrypts the traffic on your network. To switch it off: `sudo TP_HTTPS=0 bash install.sh`.

## Updating

```bash
sudo tracepoint-update
```

It fetches the newest release, says which version it updates from and to (or that there is nothing new), and runs
the installer. `sudo TP_VERSION=v1.0.0 tracepoint-update` installs a given release, `TP_VERSION=main` the newest
code; `TP_REINSTALL=1` runs the installer again without a new version (e.g. to change an option). An installation
made from your own copy is updated with `git pull` there and `sudo bash install.sh`, or switched over once with the
one-line install above.

The new version is built next to the running one and swapped in only when the build succeeded; if it then does
not start, the installer goes back to the previous version by itself. Data and settings are kept. Users see a
short break (a few seconds) and should reload the page.

Clouds converted before the Brotli compression (development versions before 1.0.0) are re-encoded once
after the update, one at a time in the background: each stays viewable until its new, about four times smaller
version is ready and checked, then the old one is deleted. Follow it with `journalctl -u tracepoint -f` or in each
scan's log; it needs free disk space of about 1.5 × the largest old cloud.

## Backups

Everything that matters is the data folder `/var/lib/tracepoint` (and, small, the settings file). The database is
written to all the time, so stop the service for the copy:

```bash
sudo systemctl stop tracepoint
sudo tar -C /var/lib -czf /mnt/backup/tracepoint-$(date +%F).tgz tracepoint
sudo systemctl start tracepoint
```

The converted scans are the bulk of it; they can be made again from the original LAS/LAZ files, so a quicker
nightly copy of only the drawing and accounts is `tracepoint.db*` (stop, copy the three `tracepoint.db` files,
start). To restore: stop the service, put the folder back, `sudo chown -R tracepoint:tracepoint /var/lib/tracepoint`,
start.

## Moving an existing installation

To bring the data of an older or hand-started tracepoint into a fresh installation, stop that server and give its
data folder to the installer:

```bash
sudo systemctl stop tracepoint        # or however the old server was started
sudo TP_IMPORT_FROM=/home/ubuntu/tp-data bash tracepoint/install.sh
```

It copies the folder (the original stays as it was) only while the new data folder is still empty, and points the
scans' stored file paths at the new place (`tools/relocate-data.mjs`). When everything works, delete the old folder.

## Logs and troubleshooting

```bash
systemctl status tracepoint
journalctl -u tracepoint -n 100        # server messages
journalctl -u tracepoint -f            # follow live
```

Each scan's conversion log is in the app: Project panel, click the scan. The installer's and updater's own log is
`/var/log/tracepoint-install.log`.

| Problem | Look at |
|---|---|
| The page does not open | `systemctl status tracepoint`; the address and port; a firewall (`ufw`) |
| A conversion fails | The scan's log in the app; free disk space (`df -h`); memory (`free -h`, see Requirements) |
| "Out of memory" or a killed converter | Add swap (Requirements) |
| Forgot a password | A master sets a new one in Users; for a master with no other master, see below |
| The update stopped | It says why; the running version is untouched. `journalctl -u tracepoint -n 50` |

**No master can sign in any more:** set a new password on the server (it asks for it twice; the account is made
active again and signed out everywhere):

```bash
sudo -u tracepoint /opt/tracepoint/node/bin/node /opt/tracepoint/app/tools/reset-password.mjs <user name>
```

## Scanner photos: lens calibration

The 360° photo view lays each Lixel K1 fisheye photo onto the cloud with the scanner's own lens calibration. Lixel
Studio's result folder does not contain it, so it was read once from one raw scan of the author's scanner
(`RAW\<scan>\*.xbin`, its `camera.yaml`) and built into tracepoint (`server/lib/photos.js`, `K1_FISHEYE`). Every K1 is
calibrated on its own: **photos from another K1, or from this one after a service or recalibration, may sit slightly
off the cloud.** Then read `camera.yaml` from a raw scan of that scanner (the `.xbin` file keeps it under `/config_file`; tracepoint has no tool for reading it) and update
`K1_FISHEYE`. **Keep at least one raw `.xbin` of each scanner** so this stays possible.

## Uninstall

```bash
sudo systemctl disable --now tracepoint tracepoint-tls.timer tracepoint-classify 2>/dev/null
sudo rm -f /etc/systemd/system/tracepoint.service /etc/systemd/system/tracepoint-tls.* /etc/systemd/system/tracepoint-classify.service
sudo systemctl daemon-reload
sudo rm -r /etc/tracepoint /opt/tracepoint
sudo rm -r /var/lib/tracepoint        # all projects, scans and drawing: back them up first
sudo userdel tracepoint
```
