# Installer: master account in the terminal, and a better look

2026-12-09 · owner's request

## Why

The owner installed tracepoint on a machine and was asked for a "secret code" when they first opened it: the
one-time setup code the installer prints and the first-run page asks for. It feels like a needless hurdle. The owner
also wants the installer (and the updater, `tracepoint-update`) to look good: a logo, colours, a progress bar,
movement while it works.

## Goals

- A first install in a terminal asks for the master account and creates it; the browser opens straight to the
  normal sign-in. No setup code is shown or asked for.
- Install and update show a logo, coloured steps with a ✔ and their time, a spinner with a timer on long steps, an
  overall progress bar, and a summary card at the end.

## Non-goals / anti-goals

- Not weakening first-run security: nobody else on the network may be able to claim the server first (that is why
  "just drop the code" was turned down).
- Not breaking unattended installs: without a terminal, piped to a file, in CI or with `TP_ASK=0`, the installer
  must still work and its output stay readable plain text.
- No new dependencies on the server (pure bash + tput/ANSI; no `dialog`, `whiptail`, `gum`).
- No change to what gets installed, or to the questions already asked (port, cadastre, AI).

## Approaches considered

- **A. The installer asks for the master account in the terminal (chosen by the owner).** No code, no open window.
- B. Drop the code: whoever opens the page first becomes master. Simplest, but anyone on the LAN could get there
  first. Rejected.

## Design

### Master account

- When: a first install (`first=yes`), after "Waiting for tracepoint to answer" succeeds (the database exists and
  is migrated), only while the server has no account (`$TP_DATA/setup-code.txt` exists) and `can_ask`.
- Asked (via `ask` / fd 3 from `/dev/tty`, as the other questions): user name (default `admin`), name (default the
  user name), password hidden (`read -s`), password again. Typed passwords show `•` per character in rich mode, nothing in
  plain mode.
- Created by a new `tools/create-master.mjs`, run as the service user (`as_user`) with `TP_HOME`; it reads
  `{ username, displayName, password }` as JSON on stdin (never in arguments or environment). Exit 0 = created,
  2 = rejected with a message on stderr (the installer shows it and asks again), other = failed.
- The account logic moves into `server/lib/auth.js` as `createFirstMaster(db, {…}, setupCodeFile)`: same
  validation as `/api/setup` (`validateUsername`, `validatePassword`), insert in one transaction only when there is
  no user, delete `setup-code.txt`. `/api/setup` uses it too, so the rules cannot drift apart.
- Ctrl+C or no terminal during the questions: no account; the summary falls back to today's setup-code lines. The
  web first-run page stays as it is for that case.
- Summary card: "Sign in as <user>" instead of the code.

### Look (install.sh and get.sh)

- **Rich mode** when stdout is a terminal, `TERM` is not `dumb`, `NO_COLOR` is unset and `TP_PLAIN` is not `1`;
  otherwise **plain mode**: today's `==> step` lines, now numbered `[3/11]`.
- **Logo**: block-letter "tracepoint" with a cyan→violet gradient (truecolor when `COLORTERM` says so, else 256
  colours), drawn with a short animation (≈1 s): a scan line sweeps left to right, points fly in and settle into
  the letters. A line under it: OS, cores, memory. On an update, a line `1.2.0 → 1.3.0`.
- **Steps**: each `say` becomes a step; done steps show `✔ name  12s`, the running one a braille spinner and a
  timer, failed `✖` in red. Skipped steps (Node.js already there) show `✔ … already there`.
- **Progress bar** on the bottom line: `━━━━━━──── 4/11 33%`; the total is counted after the preflight from the steps
  this run will do.
- **Command output** of long steps (package install, downloads, npm, uv, the build) goes to
  `/var/log/tracepoint-install.log` (root, 600, appended, a header per run). On a failure the last 20 lines are
  shown under the ✖ with the log's path. Warnings (`warn`) still print, in yellow, above the bar.
- **Questions** (port, cadastre, AI, the account) pause the spinner and bar, ask cleanly, then go on.
- **Summary card**: rounded box, address, account, HTTPS note, cadastre, AI, settings, data, logs.
- **Cleanup**: the spinner is a background process; an EXIT/INT trap stops it and restores the cursor, whatever
  happens.
- **get.sh** is run piped from curl and cannot source another file, so it carries a small copy of the logo,
  spinner and colours, shows the logo and "Downloading tracepoint 1.3.0" with a spinner, and tells install.sh
  `TP_UI_LOGO_SHOWN=1` so the logo is not drawn twice. "Already installed; nothing to do" gets the same look.

### Tests and checks

- `server/test`: `createFirstMaster` (creates, refuses a second time, refuses bad names/passwords, removes the code
  file); `create-master.mjs` end to end on a temp data folder; `/api/setup` unchanged in behaviour.
- `install-ask.test.js` style tests for the UI helpers in plain mode (numbered steps, no escape codes when
  `NO_COLOR`/not a terminal) and for the account questions (answers via `TP_TTY`, rejected then accepted).
- shellcheck stays clean. A real install and an update on the ubuntu-srv VM, watched in a terminal.

### Docs

CHANGELOG, `docs/INSTALL.md` (first sign-in, the log file, `TP_PLAIN`), both user guides (the setup-code sentence).

## Left to the builder

The exact logo art, colours and animation timing; how steps are counted; the helper function names; whether the
UI helpers live in install.sh or a sourced `tools/installer-ui.sh` (install.sh runs from a full checkout, so
sourcing is fine there).
