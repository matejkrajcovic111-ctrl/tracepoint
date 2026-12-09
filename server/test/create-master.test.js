// tools/create-master.mjs: the installer makes the first master account with it (three lines on stdin).
import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureSetupCode, verifyPassword } from '../lib/auth.js';
import { openDb } from '../lib/db.js';

const TOOL = path.resolve(import.meta.dirname, '../../tools/create-master.mjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-cm-'));
let home; let n = 0;
const run = (input) => spawnSync(process.execPath, [TOOL], { input, env: { ...process.env, TP_HOME: home }, encoding: 'utf8' });
const users = () => { const db = openDb(path.join(home, 'tracepoint.db')); try { return db.prepare('SELECT * FROM users').all(); } finally { db.close(); } };

describe('tools/create-master.mjs', () => {
  beforeEach(() => {
    n += 1;
    home = path.join(root, `h${n}`);
    fs.mkdirSync(home);
    const db = openDb(path.join(home, 'tracepoint.db'));
    ensureSetupCode(db, path.join(home, 'setup-code.txt'));
    db.close();
  });
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  it('creates the account from three lines', () => {
    const r = run('admin\n\nsecret-pass-1\n');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Created admin/);
    assert.equal(fs.existsSync(path.join(home, 'setup-code.txt')), false);
    const [u] = users();
    assert.equal(u.username, 'admin');
    assert.equal(u.display_name, 'admin');
    assert.equal(u.role, 'master');
  });

  it('keeps the password exactly', async () => {
    const pw = ' ž\\ "q" $HOME `x` 2026 ';
    const r = run(`matej\r\nMatej Krajčovič\r\n${pw}\r\n`);
    assert.equal(r.status, 0, r.stderr);
    const [u] = users();
    assert.equal(u.display_name, 'Matej Krajčovič');
    assert.equal(await verifyPassword(pw, u.password_hash), true);
  });

  it('exit 2 with the reason for a short password, nothing written', () => {
    const r = run('admin\nAdmin\nshort\n');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /at least 10 characters/);
    assert.equal(users().length, 0);
  });

  it('exit 3 when an account exists', () => {
    assert.equal(run('admin\n\nsecret-pass-1\n').status, 0);
    const r = run('other\n\nsecret-pass-2\n');
    assert.equal(r.status, 3);
    assert.match(r.stderr, /already set up/);
  });
});
