# Installer: master account in the terminal, and a better look — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A first install asks for the master account in the terminal (no setup code), and install / update show a
logo, timed steps, a spinner, a progress bar and a summary card; released as 1.3.0.

**Architecture:** The account rules move into `server/lib/auth.js` (`createFirstMaster`), used by `/api/setup` and by
a new `tools/create-master.mjs` the installer runs as the service user. All terminal drawing lives in a new
`tools/installer-ui.sh` (bash only), sourced by `install.sh` from its checkout and by `get.sh` from the copy it
just fetched (so get.sh, piped from curl, needs no copy of it).

**Tech Stack:** bash, ANSI escapes / tput, Node 24 (`node:test`, `node:sqlite`), existing test helpers
`installSh()` (server/test/helpers.js) and `getSh()` (server/test/get.test.js).

**Spec:** `docs/superpowers/specs/2026-12-09-installer-look-design.md`

## Global Constraints

- No new server dependencies: bash, coreutils, ANSI escapes only (no dialog, whiptail, gum, figlet).
- Rich mode only when stdout is a terminal, `TERM` ≠ `dumb`, `NO_COLOR` unset, `TP_PLAIN` ≠ `1`; else plain text
  `==> [n/N] step` with no escape codes. `TP_UI_FORCE=rich` forces rich (tests only, undocumented).
- The password never appears in arguments, environment, the log file or the screen.
- Install log: `/var/log/tracepoint-install.log` (root, 600, appended, a header line per run); `TP_INSTALL_LOG`
  overrides it (tests).
- Without a terminal or with `TP_ASK=0`: no account question, today's setup-code lines in the summary.
- shellcheck clean (`shellcheck install.sh get.sh tools/installer-ui.sh`), `npm test`, `npm run typecheck`,
  `npm run build` green. Never weaken a check.
- Code comments and docs in the repo's style: plain English, one comment at the top of each new file saying what
  it is for.
- Commits authored as the repo's existing identity, each ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Ctrl+C at the account question** — the service is already running; the installer must stop the spinner,
   restore the cursor and terminal echo (`stty echo`), and still print the summary with the setup code. Test in Task 5.
2. **Password typed with `\`, spaces, quotes, `$` or non-ASCII (`žltý-kôň-2026`)** — must reach the database
   unchanged. Test in Task 2 (tool) and Task 5 (`ask_secret` keeps it byte for byte).
3. **Output piped or captured (`… | sudo bash > install.txt`, CI)** — no escape codes, no animation, no `\r`. Test in Task 3.
4. **A step fails while the spinner runs** (e.g. download error) — spinner stopped, `✖`, last 20 log lines and the
   log path shown, exit code 1, no leftover background process. Test in Task 3.
5. **Update from 1.2.0** — the old `tracepoint-update` (old get.sh) runs the new install.sh: must look right with
   no logo drawn twice and no account question (an account exists). Checked on the VM in Task 8.

---

### Task 1: `createFirstMaster` shared by `/api/setup`

**Files:**
- Modify: `server/lib/auth.js` (after `ensureSetupCode`)
- Modify: `server/app.js:133-153` (`/api/setup` uses it)
- Test: `server/test/auth-firstmaster.test.js` (new); `server/test/api.test.js` must stay green unchanged

**Interfaces:**
- Produces: `export async function createFirstMaster(db, { username, displayName, password }, setupCodeFile) → { id: number, username, displayName, role: 'master' }`.
  Throws `Error` with `.code = 'invalid'` (message from `validateUsername` / `validatePassword`, or the name/length
  checks app.js does today: user name ≤ 40, display name ≤ 80, display name defaults to the user name) or
  `.code = 'exists'` ('tracepoint is already set up.'). Inserts in one transaction only when `users` is empty;
  removes `setupCodeFile`.

- [ ] **Step 1: Write the failing tests** (open a temp db with `openDb` from `server/lib/db.js`)
  - `creates the master and removes the setup code file`: after `ensureSetupCode` wrote the file, `createFirstMaster(db, { username: 'matej', displayName: 'Matej', password: 'secret-pass-1' }, file)` returns `role === 'master'`; `fs.existsSync(file) === false`; `verifyPassword('secret-pass-1', row.password_hash)` is true.
  - `refuses a second master`: second call rejects with `code === 'exists'`; still one row.
  - `refuses a bad name or password`: `'a'` and `'x y'` names → `code === 'invalid'`; password `'short'` and `'matej-secret-1'` for `matej` → `code === 'invalid'`; no row written.
  - `display name defaults to the user name`.
- [ ] **Step 2:** `node --test server/test/auth-firstmaster.test.js` → FAIL (not exported).
- [ ] **Step 3:** Implement `createFirstMaster`; change `/api/setup` to keep the code check and throttle, then call it, mapping `invalid` → 400 and `exists` → 409.
- [ ] **Step 4:** `npm test` → all pass (api.test.js setup tests included).
- [ ] **Step 5:** Commit "Master account: one function for the first master (web setup and the installer)".

### Task 2: `tools/create-master.mjs`

**Files:**
- Create: `tools/create-master.mjs`
- Test: `server/test/create-master.test.js` (new)

**Interfaces:**
- Consumes: `createFirstMaster` (Task 1), `openDb`.
- Produces: CLI `node tools/create-master.mjs`, env `TP_HOME` (default `/var/lib/tracepoint`). Reads exactly three
  lines from stdin: user name, display name (empty = user name), password (the rest of the line, unchanged; only
  the trailing `\n` / `\r\n` removed). Exit 0 + prints `Created <username>`; exit 2 + message on stderr for
  `invalid`; exit 3 + message for `exists`; exit 1 otherwise. Setup code file: `$TP_HOME/setup-code.txt`.
  (Lines instead of the spec's JSON: bash cannot escape JSON safely; a password from `read -r` has no newline.)

- [ ] **Step 1: Write the failing tests** (spawn with `execFileSync`/`spawnSync`, `input:` stdin, temp `TP_HOME` where a server-less `openDb` + `ensureSetupCode` made the db and code):
  - `creates the account from three lines`: exit 0, `setup-code.txt` gone, user `admin` is master.
  - `keeps the password exactly`: password `` ž\ "q" $HOME `x` 2026 `` → `verifyPassword` true.
  - `exit 2 with the reason for a short password`, nothing written.
  - `exit 3 when an account exists`.
- [ ] **Step 2:** run → FAIL (no file).
- [ ] **Step 3:** Implement (read stdin fully, split on `\n` into at most 3 parts, strip one trailing `\r` per line).
- [ ] **Step 4:** `npm test` → pass.
- [ ] **Step 5:** Commit "tools/create-master.mjs: make the first master account from the installer".

### Task 3: `tools/installer-ui.sh` — modes, steps, commands, failure, card

**Files:**
- Create: `tools/installer-ui.sh`
- Test: `server/test/installer-ui.test.js` (new; helper `uiSh(script, env)` like `installSh`, sourcing the UI file)

**Interfaces (all later tasks use exactly these):**
- `ui_init` — sets `UI_RICH` (1/0) per Global Constraints, colours, `UI_LOG` (`${TP_INSTALL_LOG:-/var/log/tracepoint-install.log}`, created 600, header `== tracepoint install <date> ==`), installs an EXIT/INT/TERM trap calling `ui_cleanup`.
- `ui_total N` — the number of steps for the bar.
- `ui_step "Name"` — ends the running step (as `ui_done`) and starts this one. Plain: `==> [n/N] Name`.
- `ui_done [note]` — ends the running step: rich `✔ Name  <note or seconds>`; plain nothing extra.
- `ui_run cmd args…` — runs the command with stdout+stderr appended to `UI_LOG`; returns its status.
- `ui_warn msg` — yellow `Note: msg` above the bar (plain: `Note: msg` on stderr).
- `ui_fail msg` — stops the spinner, `✖ Name` in red, then `tracepoint install stopped: msg`, the last 20 lines of `UI_LOG` and its path (stderr).
- `ui_pause` / `ui_resume` — stop / restart spinner and bar around questions.
- `ui_card "Title" "line"…` — rounded box (rich) or the title and indented lines (plain).
- `ui_cleanup` — kills the spinner, shows the cursor (`\033[?25h`), `stty echo` when a terminal; idempotent.

- [ ] **Step 1: Write the failing tests**
  - `plain when not a terminal`: `ui_init; ui_total 2; ui_step A; ui_step B; ui_done` with `TP_INSTALL_LOG` in a temp dir → output `==> [1/2] A\n==> [2/2] B` and no `\x1b` byte.
  - `NO_COLOR=1 with TP_UI_FORCE unset → plain`.
  - `ui_run logs and returns the status`: `ui_run sh -c 'echo out; echo err >&2; exit 3'; echo $?` → `3`; log contains `out` and `err`; stdout of the run itself is not on the screen.
  - `ui_fail shows the log tail`: after 30 logged lines, `ui_fail boom` stderr contains `boom`, line 30, not line 5, and the log path.
  - `rich mode draws and leaves no spinner behind` (`TP_UI_FORCE=rich`): `ui_init; ui_total 1; ui_step A; ui_run sleep 0.3; ui_done; ui_cleanup` exits 0, output contains `✔` and `\x1b[?25h`; afterwards `pgrep -f installer-ui-spinner` (spinner sets its name via `exec -a` or a marker arg) finds nothing.
  - `ui_card` plain lists title and lines.
- [ ] **Step 2:** `node --test server/test/installer-ui.test.js` → FAIL.
- [ ] **Step 3:** Implement. Rich drawing for now: static `✔`/`✖` lines and a bar line `━` done / `─` left, `n/N  pp%`; spinner = a background loop redrawing the current step line + bar every 0.1 s with braille frames `⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏` and elapsed `m:ss` (cursor up/`\r`/`\033[K`), killed by `ui_done`/`ui_pause`/`ui_cleanup`.
- [ ] **Step 4:** tests pass; `shellcheck tools/installer-ui.sh` clean.
- [ ] **Step 5:** Commit "Installer look: steps, spinner, progress bar, log file and failure tail (tools/installer-ui.sh)".

### Task 4: Logo animation and hidden input

**Files:**
- Modify: `tools/installer-ui.sh`
- Test: `server/test/installer-ui.test.js`

**Interfaces:**
- Produces: `ui_logo "subtitle line"` — skipped entirely when `TP_UI_LOGO_SHOWN=1`; plain: `tracepoint — <subtitle>`; rich: 2-line block-letter "tracepoint" (▀█▄ style, as in the spec sketch) in a rounded box, cyan→violet gradient per column (truecolor `38;2;r;g;b` when `COLORTERM` is `truecolor`/`24bit`, else 256-colour 51→45→39→63→99→135), tagline `point clouds, as a team`, then the subtitle dimmed. Animation ≈1 s total: ~12 frames of a bright scan column sweeping left→right revealing the letters, with `·` points drifting in from the right on the tagline row; then the final frame. Exports `TP_UI_LOGO_SHOWN=1`.
- Produces: `ui_secret "Prompt"` — reads one line from fd 3 (opened by install.sh's `can_ask`) with echo off, printing `•` per typed character in rich mode (handles Backspace), nothing in plain; prints the value on stdout; restores echo even when interrupted. When fd 3 is not a terminal (tests), plain `read -r`.

- [ ] **Step 1: Write the failing tests**
  - `logo plain`: `ui_logo "Ubuntu 24.04"` → `tracepoint — Ubuntu 24.04`.
  - `logo skipped when already shown`: `TP_UI_LOGO_SHOWN=1` → empty output.
  - `logo rich finishes within 2 s and contains the tagline` (`TP_UI_FORCE=rich`).
  - `ui_secret keeps the line exactly` (fd 3 from a file holding `` ž\ "q" $x ``): `exec 3<file; v=$(ui_secret P); printf %s "$v"` → identical.
- [ ] **Step 2:** run → FAIL.  **Step 3:** implement.  **Step 4:** pass + shellcheck.
- [ ] **Step 5:** Commit "Installer look: animated logo and hidden password input".

### Task 5: install.sh uses the UI and asks for the master account

**Files:**
- Modify: `install.sh` (top: source `"$SRC/tools/installer-ui.sh"` before the helpers; `say`/`warn`/`die` become `ui_step`/`ui_warn`/`ui_fail`+exit 1; `ask` calls `ui_pause`/`ui_resume`; main)
- Test: `server/test/install-ask.test.js` (extend)

**Interfaces:**
- Consumes: Tasks 2–4.
- Produces in install.sh: `ask_secret "Prompt"` (→ `ui_secret`, empty without a terminal);
  `create_master` (stdin three lines → `as_user env TP_HOME="$TP_DATA" "$TP_PREFIX/node/bin/node" "$APP/tools/create-master.mjs"`; tests override it);
  `ask_account` — returns 0 and sets `MASTER_USER` when created; 1 when no terminal / skipped / interrupted. Loop:
  user name `[admin]`, name `[<user>]`, password, again; mismatch → `ui_warn "the passwords differ."` and ask
  the password again; `create_master` exit 2 → show its message, ask everything again; exit 3 → return 1 quietly.
  An INT during it sets skip, restores echo, returns 1 (installer continues to the summary).

- [ ] **Step 1: Write the failing tests** (answers via `TP_TTY` file as the existing tests do; `create_master` stubbed to record stdin and exit with a chosen code):
  - `the account: defaults and passwords` — answers `''`,`''`,`pw-long-enough`,`pw-long-enough` → stub got `admin\nadmin\npw-long-enough\n`; `MASTER_USER=admin`.
  - `passwords that differ are asked again`.
  - `a rejected account is asked again with the reason shown` (stub exits 2 once, then 0).
  - `no terminal: nothing asked, returns 1`; `TP_ASK=0`: same.
  - `plain output has no escape codes`: `ui_init; ui_step X` via `installSh` with no terminal → no `\x1b`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** Wire main:
  - after the preflight: `ui_init`; `ui_logo "<os_name> · <cores> cores · <GB> GB"` (subtitle from `nproc` and MemTotal); count steps this run will do into `ui_total` (every `say` call site that will run given `first`, `need`, Node/converter/uv/Python already present, `classify_on`, `TP_IMPORT_FROM`, `https_on`, plus "Master account" on a first install with a terminal).
  - each `say "…"` → `ui_step "…"`; a step whose work is already there ends with `ui_done "already there"`.
  - every long command (`install_packages`, `fetch`/curl, tar, uv/pip installs, `npm ci`, `npm run build`, `npm prune`, data copy) runs via `ui_run`; drop their `>/dev/null`. The `npm run -s build || npm run -s build` retry becomes one `ui_run npm run -s build`.
  - after "Waiting for tracepoint to answer": on a first install with `setup-code.txt` present, `ui_step "Master account"` then `ask_account`.
  - the summary is `ui_card "tracepoint is running" …` with `Open`, HTTPS lines, `Sign in as  $MASTER_USER` when made, else the existing setup-code lines, then Cadastre/AI/Settings/Data/Logs and `Install log  $UI_LOG`; firewall warnings stay after it.
- [ ] **Step 4:** `npm test` pass; `shellcheck install.sh` clean; `bash -n install.sh`.
- [ ] **Step 5:** Commit "Installer: asks for the master account instead of a setup code; logo, steps, spinner, progress bar".

### Task 6: get.sh (install line and `tracepoint-update`)

**Files:**
- Modify: `get.sh`
- Test: `server/test/get.test.js` (existing tests stay green; add one)

**Interfaces:**
- Consumes: `ui_*` from `$src/tools/installer-ui.sh` once fetched.
- Behaviour: before fetching, a single self-contained spinner line `Getting tracepoint <version>…` (≤15 lines of
  bash inside get.sh, plain `==>` when not a terminal); after `fetch_source`, if `$src/tools/installer-ui.sh`
  exists, source it, `ui_init`, `ui_logo` with subtitle `update 1.2.0 → 1.3.0` (or `install 1.3.0`), and run
  install.sh with `TP_UI_LOGO_SHOWN=1`. "Already installed; nothing to do" printed as a `ui_card`. Without the
  file (an old version picked via TP_VERSION) behave as today.

- [ ] **Step 1: Write the failing test** `version line for an update`: a function `update_line before after` → `update 1.2.0 → 1.3.0`; with empty before → `install 1.3.0`.
- [ ] **Step 2:** FAIL.  **Step 3:** implement.  **Step 4:** `node --test server/test/get.test.js` pass; shellcheck clean.
- [ ] **Step 5:** Commit "tracepoint-update and the install line: the same look, from → to version".

### Task 7: Docs, changelog, version 1.3.0

**Files:** `CHANGELOG.md` (new `## 1.3.0 · <date>` section: Installer), `docs/INSTALL.md` (lines ~55-70: the account
question replaces the code; fallback; `TP_PLAIN`; the install log), `docs/guide/en.md:17` and `docs/guide/sk.md`
(same sentence in Slovak), `package.json` + `package-lock.json` version `1.3.0` (`npm version 1.3.0 --no-git-tag-version`),
`docs/ARCHITECTURE.md` Accounts bullet on the setup code.

- [ ] **Step 1:** Edit; `npm test` (guide.test.js checks the guides) and `npm run build` pass.
- [ ] **Step 2:** Commit "1.3.0: installer asks for the master account; new look".

### Task 8: Real install and update on the ubuntu-srv VM

- [ ] **Step 1:** Clear the VM's stale host key (`ssh-keygen -R "[127.0.0.1]:2222"`), check SSH works.
- [ ] **Step 2: Update test** — on the VM install 1.2.0 (`TP_VERSION=v1.2.0`, from the Gitea repo via `TP_REPO`) and
  create a master via the web code; then run this branch's get.sh with `TP_VERSION=installer-look`. Expect: logo
  once, `update 1.2.0 → 1.3.0`, timed steps, bar reaching 100 %, no account question, card, service up
  (`curl -k https://127.0.0.1:<port>/login` 200), existing sign-in works.
- [ ] **Step 3: Fresh install test** — remove tracepoint (`systemctl disable --now tracepoint`, delete
  `/opt/tracepoint /var/lib/tracepoint /etc/tracepoint`), install from the branch in an interactive `ssh -t`.
  Expect: account questions, card says `Sign in as`, `/api/session` → `setupNeeded: false`, sign-in with that
  account works, no `setup-code.txt`.
- [ ] **Step 4:** Repeat Step 3 with `TP_ASK=0 … | tee out.txt`: no escape codes in `out.txt`, setup code shown.
- [ ] **Step 5:** Ctrl+C at the password question: summary with setup code, terminal echo works afterwards.
- [ ] **Step 6:** Show the owner the screenshots / a recording of the fresh install for a look check before release.

### Task 9: Release 1.3.0

- [ ] **Step 1:** Whole-branch review; fix findings.
- [ ] **Step 2:** Merge `installer-look` into `main` (fast-forward or merge commit), tag `v1.3.0` annotated.
- [ ] **Step 3:** Push `main` and the tag to `origin` (Gitea) and `github`; check the GitHub release workflow made
  release v1.3.0 with the CHANGELOG notes.
- [ ] **Step 4:** On the VM, `sudo tracepoint-update` from the released tag: nothing to do / or updates cleanly.
