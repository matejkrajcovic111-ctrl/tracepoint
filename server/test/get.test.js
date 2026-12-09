// get.sh, the one-line installer and `tracepoint-update`: which version it picks and how it fetches the source,
// run in bash against a local repository.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GET = fileURLToPath(new URL('../../get.sh', import.meta.url));
const slash = (p) => p.replace(/\\/g, '/');
const env = { ...process.env, TP_SOURCE_ONLY: '1', GET: slash(GET), MSYS_NO_PATHCONV: '1', GIT_CONFIG_NOSYSTEM: '1' };
const getSh = (script) => execFileSync('bash', ['-c', `. "$GET"\n${script}`], { env, encoding: 'utf8', stdio: 'pipe' }).trim();
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args],
  { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

describe('get.sh', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-get-'));
  const repo = path.join(dir, 'repo');
  const src = slash(path.join(dir, 'src'));
  const commit = (msg) => {
    fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'tracepoint', version: msg }, null, 2));
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', msg);
    return git(repo, 'rev-parse', 'HEAD');
  };
  const ids = {};
  before(() => {
    fs.mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    for (const v of ['1.0.0', '1.2.0', '1.10.0', '2.0.0-rc1']) { ids[v] = commit(v); git(repo, 'tag', '-a', `v${v}`, '-m', v); }
    git(repo, 'tag', 'ui-something');
    ids.main = commit('main work');
  });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('picks the newest release tag by version order, not by name, and leaves out pre-releases', () => {
    assert.equal(getSh(`pick_version "${slash(repo)}" ""`), 'v1.10.0');
  });

  it('takes a version that is asked for as it is', () => {
    assert.equal(getSh(`pick_version "${slash(repo)}" main`), 'main');
    assert.equal(getSh(`pick_version "${slash(repo)}" v1.2.0`), 'v1.2.0');
  });

  it('a repository without release tags gives main', () => {
    const bare = path.join(dir, 'untagged');
    fs.mkdirSync(bare);
    git(bare, 'init', '-q', '-b', 'main');
    assert.equal(getSh(`pick_version "${slash(bare)}" ""`), 'main');
  });

  it('clones the source and checks out the chosen version', () => {
    assert.equal(getSh(`fetch_source "${slash(repo)}" "${src}" v1.10.0`), ids['1.10.0']);
    assert.match(fs.readFileSync(path.join(src, 'package.json'), 'utf8'), /"1\.10\.0"/);
  });

  it('later runs fetch what is new, and throw away changes made in the copy', () => {
    fs.writeFileSync(path.join(src, 'package.json'), 'edited by hand');
    git(repo, 'checkout', '-q', ids['1.10.0']);
    const v = commit('1.11.0');
    git(repo, 'tag', '-a', 'v1.11.0', '-m', '1.11.0');
    git(repo, 'checkout', '-q', 'main');
    assert.equal(getSh(`pick_version "${slash(src)}" ""`), 'v1.10.0', 'the copy itself does not know the new tag yet');
    assert.equal(getSh(`fetch_source "${slash(repo)}" "${src}" v1.11.0`), v);
    assert.match(fs.readFileSync(path.join(src, 'package.json'), 'utf8'), /"1\.11\.0"/);
  });

  it('main means the newest commit of the main branch', () => {
    assert.equal(getSh(`fetch_source "${slash(repo)}" "${src}" main`), ids.main);
  });

  it('a version that does not exist stops with a clear message', () => {
    assert.throws(() => getSh(`fetch_source "${slash(repo)}" "${src}" v9.9.9`), (e) => /no version v9\.9\.9/.test(e.stderr));
  });

  it('reads the version from a copy, and gives nothing (without failing) before there is one', () => {
    assert.equal(getSh(`version_of "${src}"`), 'main work'); // the copy is at main since the test before
    assert.equal(getSh(`set -euo pipefail; v=$(version_of "${slash(path.join(dir, 'nothing'))}"); echo "[$v]"`), '[]');
  });

  it('the update command is a copy of the script with this installation\'s folder built in', () => {
    const cmd = slash(path.join(dir, 'tracepoint-update'));
    getSh(`install_update_command "${cmd}" /srv/tp`);
    const text = fs.readFileSync(cmd, 'utf8');
    assert.match(text, /^DEFAULT_PREFIX=\/srv\/tp$/m);
    assert.equal(text.replace(/^DEFAULT_PREFIX=.*$/m, ''), fs.readFileSync(GET, 'utf8').replace(/^DEFAULT_PREFIX=.*$/m, ''));
    if (process.platform !== 'win32') assert.ok(fs.statSync(cmd).mode & 0o100, 'executable');
  });
});

describe('get.sh look', () => {
  it('the line under the logo: update from → to, or a new install', () => {
    assert.equal(getSh('update_line 1.2.0 1.3.0'), 'update 1.2.0 → 1.3.0');
    assert.equal(getSh('update_line "" 1.3.0'), 'install 1.3.0');
    assert.equal(getSh('update_line 1.3.0 1.3.0'), 'version 1.3.0', 'the same version: no arrow');
  });

  it('getting the source shows one plain line when not a terminal', () => {
    assert.equal(getSh('fetching_start "v1.3.0"; fetching_stop'), '==> Getting tracepoint v1.3.0');
  });
});
