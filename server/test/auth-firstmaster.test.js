// The first master account (createFirstMaster): made by the web first-run page and by the installer alike.
import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFirstMaster, ensureSetupCode, verifyPassword } from '../lib/auth.js';
import { openDb } from '../lib/db.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-first-'));
let db; let file; let n = 0;
const users = () => db.prepare('SELECT * FROM users').all();

describe('createFirstMaster', () => {
  beforeEach(() => {
    db?.close();
    n += 1;
    db = openDb(path.join(dir, `t${n}.db`));
    file = path.join(dir, `setup-code-${n}.txt`);
    ensureSetupCode(db, file);
  });
  after(() => { db?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  it('creates the master and removes the setup code file', async () => {
    assert.ok(fs.existsSync(file));
    const u = await createFirstMaster(db, { username: 'matej', displayName: 'Matej', password: 'secret-pass-1' }, file);
    assert.equal(u.role, 'master');
    assert.equal(u.username, 'matej');
    assert.equal(u.displayName, 'Matej');
    assert.equal(fs.existsSync(file), false);
    const [row] = users();
    assert.equal(row.role, 'master');
    assert.equal(await verifyPassword('secret-pass-1', row.password_hash), true);
  });

  it('refuses a second master', async () => {
    await createFirstMaster(db, { username: 'matej', password: 'secret-pass-1' }, file);
    await assert.rejects(createFirstMaster(db, { username: 'other', password: 'secret-pass-2' }, file),
      (e) => e.code === 'exists' && e.status === 409);
    assert.equal(users().length, 1);
  });

  it('refuses a bad name or password and writes nothing', async () => {
    for (const [username, password] of [['a', 'secret-pass-1'], ['x y', 'secret-pass-1'], ['matej', 'short'], ['matej', 'matej-secret-1']]) {
      await assert.rejects(createFirstMaster(db, { username, password }, file), (e) => e.code === 'invalid' && e.status === 400,
        `${username} / ${password}`);
    }
    assert.equal(users().length, 0);
    assert.ok(fs.existsSync(file), 'the setup code stays while there is no account');
  });

  it('display name defaults to the user name', async () => {
    const u = await createFirstMaster(db, { username: 'matej', displayName: '  ', password: 'secret-pass-1' }, file);
    assert.equal(u.displayName, 'matej');
  });
});
