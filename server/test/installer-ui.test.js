// tools/installer-ui.sh: how the installer and the updater draw (steps, spinner, bar, log, failure, card, logo).
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const UI = path.resolve(import.meta.dirname, '../../tools/installer-ui.sh').replace(/\\/g, '/');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-ui-'));
const unix = (p) => p.replace(/\\/g, '/');
let n = 0;
/** Runs `script` in bash with the UI loaded; stdout is not a terminal (as in CI or a captured install). */
function uiSh(script, env = {}) {
  n += 1;
  const log = path.join(dir, `install-${n}.log`);
  const r = spawnSync('bash', ['-c', `. "${UI}"\n${script}`], {
    env: { ...process.env, TP_INSTALL_LOG: unix(log), NO_COLOR: '', TP_PLAIN: '', TP_UI_FORCE: '', TP_UI_LOGO_SHOWN: '', MSYS_NO_PATHCONV: '1', ...env },
    encoding: 'utf8',
  });
  return { out: r.stdout, err: r.stderr, status: r.status, log: fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '' };
}
const ESC = '\x1b';

describe('installer UI', () => {
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('plain when not a terminal: numbered steps, no escape codes', () => {
    const r = uiSh('ui_init; ui_total 2; ui_step A; ui_step B; ui_done');
    assert.equal(r.status, 0, r.err);
    assert.equal(r.out.trim(), '==> [1/2] A\n==> [2/2] B');
    assert.ok(!r.out.includes(ESC) && !r.err.includes(ESC));
  });

  it('NO_COLOR keeps it plain even when rich is possible', () => {
    const r = uiSh('ui_init; echo "rich=$UI_RICH"', { NO_COLOR: '1' });
    assert.equal(r.out.trim(), 'rich=0');
    assert.match(uiSh('ui_init; echo "rich=$UI_RICH"', { TP_UI_FORCE: 'rich' }).out, /^rich=1\n/);
  });

  it('the log gets a header per run', () => {
    const r = uiSh('ui_init');
    assert.match(r.log, /^== tracepoint install \d{4}-\d\d-\d\d \d\d:\d\d:\d\d ==$/m);
  });

  it('ui_run logs the output and returns the status', () => {
    const r = uiSh(`ui_init; ui_step A; ui_run sh -c 'echo out-line; echo err-line >&2; exit 3' && echo ok || echo "status=$?"`);
    assert.match(r.out, /status=3/);
    assert.ok(!r.out.includes('out-line') && !r.err.includes('err-line'), 'nothing of the command on the screen');
    assert.match(r.log, /out-line/);
    assert.match(r.log, /err-line/);
  });

  it('ui_fail shows the message, the last 20 log lines and the log path', () => {
    const r = uiSh(`ui_init; ui_total 3; ui_step Download; ui_run sh -c 'i=1; while [ $i -le 30 ]; do echo "line $i"; i=$((i+1)); done'; ui_fail "download failed"`);
    assert.match(r.err, /download failed/);
    assert.match(r.err, /line 30/);
    assert.match(r.err, /line 11\b/);
    assert.ok(!/line 10\b/.test(r.err), 'only the last 20 lines');
    assert.ok(r.err.includes('install-'), 'the log path');
  });

  it('rich mode draws ✔ and leaves no spinner or hidden cursor behind', () => {
    const r = uiSh('ui_init; ui_total 1; ui_step A; ui_run sleep 0.3; pid=$UI_SPIN_PID; ui_done; ui_cleanup; echo; [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null && echo spinner-gone', { TP_UI_FORCE: 'rich' });
    assert.equal(r.status, 0, r.err);
    assert.ok(r.out.includes('✔'));
    assert.ok(r.out.includes(`${ESC}[?25h`), 'cursor shown again');
    assert.match(r.out, /spinner-gone/);
  });

  it('a failing step in rich mode stops the spinner and marks ✖', () => {
    const r = uiSh('ui_init; ui_total 2; ui_step A; pid=$UI_SPIN_PID; ui_fail boom; ! kill -0 "$pid" 2>/dev/null && echo spinner-gone', { TP_UI_FORCE: 'rich' });
    assert.ok(r.err.includes('✖'));
    assert.match(r.out, /spinner-gone/);
  });

  it('a script that exits mid-step cleans up by itself', () => {
    const r = uiSh('ui_init; ui_step A; echo "$UI_SPIN_PID" > "$TP_INSTALL_LOG.pid"; exit 1', { TP_UI_FORCE: 'rich' });
    const pid = fs.readFileSync(`${path.join(dir, `install-${n}.log`)}.pid`, 'utf8').trim();
    assert.equal(r.status, 1);
    assert.ok(r.out.includes(`${ESC}[?25h`));
    assert.equal(spawnSync('bash', ['-c', `kill -0 ${pid} 2>/dev/null`]).status, 1, 'spinner stopped');
  });

  it('ui_card plain: title and indented lines', () => {
    const r = uiSh('ui_init; ui_card "tracepoint is running" "Open   http://x:3400/" "Data   /var/lib/tracepoint"');
    assert.equal(r.out.trim(), 'tracepoint is running\n  Open   http://x:3400/\n  Data   /var/lib/tracepoint');
  });

  it('ui_card rich: a rounded box', () => {
    const r = uiSh('ui_init; ui_card "Title" "line one"', { TP_UI_FORCE: 'rich' });
    assert.ok(r.out.includes('╭') && r.out.includes('╯') && r.out.includes('line one'));
  });

  it('ui_warn plain goes to stderr as a note', () => {
    const r = uiSh('ui_init; ui_warn "low memory"');
    assert.equal(r.err.trim(), 'Note: low memory');
  });
  it('logo plain: the name and the subtitle', () => {
    assert.equal(uiSh('ui_init; ui_logo "Ubuntu 24.04"').out.trim(), 'tracepoint — Ubuntu 24.04');
  });

  it('logo skipped when already shown (get.sh drew it), and marks itself shown', () => {
    assert.equal(uiSh('ui_init; ui_logo "x"', { TP_UI_LOGO_SHOWN: '1' }).out.trim(), '');
    assert.equal(uiSh('ui_init; ui_logo "x" >/dev/null; echo "$TP_UI_LOGO_SHOWN"').out.trim(), '1');
  });

  it('logo rich: animated, done within 2 s, with the tagline', () => {
    const t = Date.now();
    const r = uiSh('ui_init; ui_logo "Ubuntu 24.04 · 16 cores"', { TP_UI_FORCE: 'rich', COLORTERM: 'truecolor' });
    assert.equal(r.status, 0, r.err);
    assert.ok(Date.now() - t < 2000 + 1500, 'about a second (plus bash start-up)');
    assert.ok(r.out.includes('point clouds, as a team'));
    assert.ok(r.out.includes('\x1b[38;2;'), 'truecolor gradient');
    assert.ok(r.out.includes('▀') && r.out.includes('▄'), 'the block letters');
  });

  it('ui_secret keeps the line exactly (not a terminal: read as it is)', () => {
    const f = path.join(dir, 'secret.txt');
    fs.writeFileSync(f, ' ž\\ "q" $x `y` \r\n');
    const r = uiSh(`exec 3<"${unix(f)}"; ui_init; v=$(ui_secret "Password"); printf '[%s]' "$v"`, { TP_TTY_OUT: '/dev/null' });
    assert.equal(r.out.trim(), '[ ž\\ "q" $x `y` ]');
  });

  it('ui_secret with nothing to read gives an empty answer', () => {
    const r = uiSh(`exec 3</dev/null; ui_init; v=$(ui_secret "Password"); printf '[%s]' "$v"`, { TP_TTY_OUT: '/dev/null' });
    assert.equal(r.out.trim(), '[]');
  });
  it('ui_note: a plain information line', () => {
    assert.equal(uiSh('ui_init; ui_note "AI classification: not offered"').out.trim(), 'AI classification: not offered');
  });

  it('ui_warn while paused does not start the spinner again', () => {
    const r = uiSh('ui_init; ui_total 1; ui_step A; ui_pause; ui_warn "x"; echo "pid=[$UI_SPIN_PID]"', { TP_UI_FORCE: 'rich' });
    assert.match(r.out, /pid=\[\]/);
  });

  it('works before ui_init (an early stop): plain, nothing logged', () => {
    const r = uiSh('ui_warn "early"; ui_fail "stopped early"; echo done');
    assert.match(r.err, /Note: early/);
    assert.match(r.err, /tracepoint install stopped: stopped early/);
    assert.ok(!r.err.includes('install log'), 'no log yet');
    assert.match(r.out, /done/);
  });
  it('a command that fails inside a step (set -e, no die) still says it stopped, with the log', () => {
    for (const env of [{}, { TP_UI_FORCE: 'rich' }]) {
      const r = uiSh('set -e; ui_init; ui_total 2; ui_step Unpacking; ui_run sh -c "echo disk full; exit 2"; false; echo not-reached', env);
      r.err = r.err.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''); // colours in rich mode
      assert.equal(r.status, 2, 'the failing command (ui_run, exit 2) ends the script');
      assert.ok(!r.out.includes('not-reached'));
      assert.match(r.err, /tracepoint install stopped: the step "Unpacking" failed \(exit 2\)/);
      assert.match(r.err, /disk full/, 'the log tail');
      assert.ok(r.err.includes('install-'), 'the log path');
    }
  });

  it('plain failure output has no escape codes at all', () => {
    const r = uiSh('ui_init; ui_step A; ui_fail boom');
    assert.ok(!r.err.includes(ESC) && !r.out.includes(ESC));
  });

  it('password keys: control keys and arrow keys are not part of the password; Backspace and Ctrl+U edit', () => {
    const f = path.join(dir, 'keys.txt');
    // a, b, ←(ESC [ D), c, Ctrl+D, Backspace, d, Ctrl+W, ž, Enter
    fs.writeFileSync(f, Buffer.concat([Buffer.from('ab\x1b[Dc\x04\x7fd\x17ž\n'), Buffer.from('xy\x15pq\n')]));
    const r = uiSh(`exec 3<"${unix(f)}"; ui_init; v=$(ui_secret_keys); w=$(ui_secret_keys); printf '[%s][%s]' "$v" "$w"`, { TP_TTY_OUT: '/dev/null', LC_ALL: 'C.UTF-8' });
    assert.equal(r.out.trim(), '[abdž][pq]');
  });
});
