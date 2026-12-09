// install.sh's questions and system checks, run in bash as the installer runs them.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installSh } from './helpers.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-ask-'));
const unix = (p) => p.replace(/\\/g, '/');
/** Answers typed at the terminal, one per line. */
const answers = (...lines) => {
  const f = path.join(dir, `tty-${Math.random().toString(36).slice(2)}`);
  fs.writeFileSync(f, lines.map((l) => `${l}\n`).join(''));
  return { TP_TTY: unix(f), TP_TTY_OUT: '/dev/null' };
};
const noTerminal = { TP_TTY: unix(path.join(dir, 'no-such-terminal')), TP_TTY_OUT: '/dev/null' };
// Ports 3400 and 3401 taken, every other one free.
const busy = 'port_used() { [ "$1" = 3400 ] || [ "$1" = 3401 ]; }\nport_listener() { echo nginx; }\n';

describe('install.sh questions', () => {
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('without a terminal every question takes its answer in brackets', () => {
    assert.equal(installSh('can_ask || true; ask "Port" 3400', noTerminal), '3400');
    assert.equal(installSh('can_ask || true; ask_yes "Parcels?" n && echo yes || echo no', noTerminal), 'no');
  });

  it('TP_ASK=0 asks nothing even with a terminal', () => {
    assert.equal(installSh('can_ask || true; ask "Port" 3400', { ...answers('8080'), TP_ASK: '0' }), '3400');
  });

  it('reads the answers in order, Enter takes the answer in brackets', () => {
    const out = installSh('can_ask || true; a=$(ask A 1); b=$(ask B 2); c=$(ask C 3); echo "$a $b $c"', answers('x', '', 'z'));
    assert.equal(out, 'x 2 z');
  });

  it('yes or no: y, yes, a (áno) and n; anything else is asked again', () => {
    const yn = (...a) => installSh('can_ask || true; ask_yes "Q?" n && echo yes || echo no', answers(...a)).split('\n').pop();
    assert.equal(yn('y'), 'yes');
    assert.equal(yn('Yes'), 'yes');
    assert.equal(yn('a'), 'yes');
    assert.equal(yn(''), 'no');
    assert.equal(yn('maybe', 'y'), 'yes');
  });

  it('the port: 3400 when it is free', () => {
    assert.equal(installSh('port_used() { false; }\ncan_ask || true; pick_port 3400', answers('')), '3400');
  });

  it('the port: 3400 taken, the next free one is offered and Enter takes it', () => {
    assert.equal(installSh(`${busy}can_ask || true; pick_port 3400`, answers('')), '3402');
  });

  it('the port: a taken or nonsense port is asked again; any free one is fine', () => {
    assert.equal(installSh(`${busy}can_ask || true; pick_port 3400`, answers('3400', 'abc', '80', '8080')), '8080');
  });

  it('the port without a terminal: the next free one, without asking', () => {
    assert.equal(installSh(`${busy}can_ask || true; pick_port 3400`, noTerminal), '3402');
  });
});

describe('install.sh on other systems', () => {
  it('names the packages each package manager calls them', () => {
    const pkg = (m, c) => installSh(`pkg_for ${m} ${c}`);
    assert.equal(pkg('apt-get', 'xz'), 'xz-utils');
    assert.equal(pkg('dnf', 'xz'), 'xz');
    assert.equal(pkg('dnf', 'ip'), 'iproute');
    assert.equal(pkg('zypper', 'ip'), 'iproute2');
    assert.equal(pkg('dnf', 'useradd'), 'shadow-utils');
    assert.equal(pkg('apt-get', 'useradd'), 'passwd');
    assert.equal(pkg('pacman', 'libstdc++'), 'gcc-libs');
    assert.equal(pkg('apt-get', 'libstdc++'), 'libstdc++6');
  });

  it('asks for only what is missing, each package once', () => {
    const script = 'command() { case "$2" in xz|ip) return 1 ;; *) return 0 ;; esac; }\nhas_libstdcxx() { false; }\nhas_certs() { true; }\nmissing_packages dnf';
    assert.equal(installSh(script), 'iproute libstdc++ xz');
    assert.equal(installSh('command() { return 0; }\nhas_libstdcxx() { true; }\nhas_certs() { true; }\nmissing_packages apt-get'), '');
  });

  it('compares C library versions as numbers (2.28 is the oldest it runs on)', () => {
    const ok = (v) => installSh(`version_at_least ${v} 2.28 && echo y || echo n`);
    assert.equal(ok('2.28'), 'y');
    assert.equal(ok('2.31'), 'y');
    assert.equal(ok('2.100'), 'y');
    assert.equal(ok('2.17'), 'n');
  });

  it('finds the server addresses without `hostname -I` too (ip)', () => {
    const script = 'hostname() { return 1; }\nip() { printf "2: eth0    inet 10.1.2.3/24 brd x scope global eth0\\n2: eth0    inet6 2001:db8::7/64 scope global\\n"; }\nhost_addrs';
    assert.equal(installSh(script).trim(), '10.1.2.3 2001:db8::7');
  });
});

describe('install.sh AI classification check', () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-nvsmi-'));
  after(() => fs.rmSync(bin, { recursive: true, force: true }));
  /** A graphics card as nvidia-smi reports it ("driver, MB"); null: no nvidia-smi at all. */
  const check = (card) => {
    const d = path.join(bin, String(Math.random()).slice(2));
    fs.mkdirSync(d);
    if (card != null) fs.writeFileSync(path.join(d, 'nvidia-smi'), `#!/bin/sh\necho "${card}"\n`, { mode: 0o755 });
    const posix = unix(d).replace(/^([A-Za-z]):/, (_, l) => `/${l.toLowerCase()}`);
    const script = `PATH="${posix}:/usr/bin:/bin"; TP_PREFIX="${unix(d)}"; CLASSIFY_MIN_DISK_GB=0\nclassify_check && echo OK || true`;
    return installSh(script);
  };

  it('no NVIDIA driver: not offered, and says why', () => {
    assert.match(check(null), /no NVIDIA graphics card driver/);
  });

  it('a driver older than CUDA 12 needs', () => {
    assert.match(check('470.82, 8192'), /driver 470\.82 is older than 525/);
  });

  it('a card with too little memory', () => {
    assert.match(check('550.54, 4096'), /4096 MB of memory; it needs 6 GB/);
  });

  it('a recent driver and enough memory: offered', () => {
    assert.equal(check('550.54, 8188'), 'OK');
  });
});

describe('install.sh master account question', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-acct-'));
  after(() => fs.rmSync(d, { recursive: true, force: true }));
  // Its own answer files (the first group removes its folder when it ends).
  const answers = (...lines) => {
    const f = path.join(d, `tty-${Math.random().toString(36).slice(2)}`);
    fs.writeFileSync(f, lines.map((l) => `${l}\n`).join(''));
    return { TP_TTY: unix(f), TP_TTY_OUT: '/dev/null' };
  };
  /**
   * ask_account with create_master stubbed: each call appends what it got on stdin to a file and exits with the
   * next of `codes` (then 0). Returns the script's output and the stub's inputs.
   */
  const account = (env, codes = []) => {
    const got = unix(path.join(d, `got-${Math.random().toString(36).slice(2)}`));
    // create_master runs in a pipe (a subshell): it counts its calls in a file.
    const stub = `codes=(${codes.join(' ')})
create_master() { cat >> "${got}"; echo "--" >> "${got}"; local calls c; calls=$(grep -c -- '^--$' "${got}"); c=\${codes[calls - 1]:-0}; [ "$c" = 2 ] && echo "Password must have at least 10 characters." >&2; return "$c"; }
`;
    const out = installSh(`${stub}if ask_account; then echo "made=$MASTER_USER"; else echo "none"; fi`, env);
    return { out, got: fs.existsSync(got) ? fs.readFileSync(got, 'utf8') : '' };
  };

  it('defaults: admin, the name the same, the password typed twice', () => {
    const r = account(answers('', '', 'pw-long-enough', 'pw-long-enough'));
    assert.match(r.out, /made=admin$/);
    assert.equal(r.got, 'admin\nadmin\npw-long-enough\n--\n');
  });

  it('passwords that differ are asked again', () => {
    const r = account(answers('matej', 'Matej K', 'one-password', 'two-password', 'pw-long-enough', 'pw-long-enough'));
    assert.match(r.out, /made=matej$/);
    assert.equal(r.got, 'matej\nMatej K\npw-long-enough\n--\n');
  });

  it('a refused account is asked again, the reason shown', () => {
    const r = account(answers('admin', '', 'short', 'short', 'admin', '', 'pw-long-enough', 'pw-long-enough'), [2]);
    assert.match(r.out, /made=admin$/);
    assert.equal(r.got.split('--\n').length - 1, 2, 'two tries');
  });

  it('gives up after 5 refused tries', () => {
    const r = account(answers(...Array(30).fill('x')), [2, 2, 2, 2, 2, 2, 2]);
    assert.match(r.out, /none$/);
    assert.equal(r.got.split('--\n').length - 1, 5);
  });

  it('an account made meanwhile (exit 3): no account, nothing more asked', () => {
    const r = account(answers('admin', '', 'pw-long-enough', 'pw-long-enough'), [3]);
    assert.match(r.out, /none$/);
  });

  it('no terminal, or TP_ASK=0: nothing asked, no account', () => {
    assert.match(account(noTerminal).out, /none$/);
    const r = account({ ...answers('a', '', 'pw-long-enough', 'pw-long-enough'), TP_ASK: '0' });
    assert.match(r.out, /none$/);
    assert.equal(r.got, '');
  });

  it('ask_secret keeps the password byte for byte', () => {
    assert.equal(installSh('can_ask || true; v=$(ask_secret P); printf "[%s]" "$v"', answers(' ž\\ "q" $x ')), '[ ž\\ "q" $x ]');
  });

  it('plain output has no escape codes', () => {
    const out = installSh('ui_init; ui_step X; ui_done', { ...noTerminal, TP_INSTALL_LOG: unix(path.join(d, 'i.log')) });
    assert.equal(out, '==> X');
  });
});

describe('install.sh app_version', () => {
  it('reads the version from package.json', () => {
    assert.equal(installSh(`app_version "${unix(path.resolve(import.meta.dirname, '../..'))}"`), JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../package.json'), 'utf8')).version);
  });
});
