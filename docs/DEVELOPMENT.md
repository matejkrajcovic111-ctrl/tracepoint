# Development

## Requirements

- Node.js 24 (the server uses the built-in `node:sqlite`; tests run TypeScript directly).
- For conversions: PotreeConverter 2.1.2 (Linux) and `libtbb12`. Development on Windows works for everything except
  conversion; the test server is the Ubuntu VM.

## Run the tests

```bash
npm ci
npm test            # server API tests + web unit tests
npm run typecheck   # TypeScript, web app
npm run build       # web app → dist/
```

Server tests start an isolated instance (own temp folder, random port) with a fake PotreeConverter, so they need
no converter and leave nothing behind.

## Install on a server

See [INSTALL.md](INSTALL.md): `sudo bash install.sh` from a checkout installs or updates the service. Test changes
to `install.sh` on a throwaway machine or VM; CI only runs shellcheck on it.

## Run a development server (Linux)

```bash
npm ci && npm run build
TP_HOME=~/tp-data bash tools/dev-restart.sh       # prints the setup code on first start
```

Open `http://<server>:3400`, enter the setup code and create the master account.

For fast front-end work, `TP_DEV_SERVER=http://<server>:3400 npm run dev:web` serves the web app with hot reload
and forwards `/api`, `/data` and `/ws` to that server.

## Settings

All settings are `TP_*` environment variables; [INSTALL.md](INSTALL.md#settings) lists them. Without any, a
development server keeps its data in `./data` and listens on port 3400.

## Upgrading dockview

Its npm package ships the stylesheet only inside the UMD bundle. After changing the version run
`node tools/extract-dockview-css.mjs` and commit `web/src/styles/dockview.css`; CI checks that they match.

## Checks on every push

`.github/workflows/check.yml` (GitHub Actions; `.gitea/workflows/check.yml` runs the same steps on the Gitea mirror):
tests, type-check, build, dockview stylesheet, syntax of the server scripts, shellcheck, Python syntax, and
`npm audit` for the production dependencies.

## Contributing

1. Every change comes with a test where the code allows it, and the checks above stay green. Never weaken a check
   to get a change through.
2. Keep installation values out of the repository: passwords, tokens, host names and personal paths belong in the
   server's `TP_*` settings, not in code, tests or documentation.
3. Coordinates are national-grid values: keep them float64 on the server and render them relative to the project
   origin (single-precision floats on the graphics card lose millimetres there).
4. A change users notice goes into [CHANGELOG.md](../CHANGELOG.md) and, if it changes how the app is used, into
   both user guides ([English](guide/en.md), [Slovak](guide/sk.md)).
