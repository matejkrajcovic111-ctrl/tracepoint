// Resetting a password on the server (tools/reset-password.mjs), for when no master can sign in.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createSession, hashPassword, resetPassword, sessionUser, verifyPassword } from '../lib/auth.js';
import { openDb } from '../lib/db.js';

test('sets a new password, signs the user out everywhere and re-activates the account', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-resetpw-'));
  const db = openDb(path.join(dir, 'tracepoint.db'));
  db.prepare(`INSERT INTO users (username, display_name, password_hash, role, active) VALUES ('Owner', 'O', 'x', 'master', 0)`).run();
  const token = createSession(db, 1, 30);
  const u = await resetPassword(db, 'owner', 'new-password-1'); // user names ignore case
  assert.equal(u.username, 'Owner');
  const row = db.prepare('SELECT * FROM users WHERE id = 1').get();
  assert.equal(await verifyPassword('new-password-1', row.password_hash), true);
  assert.equal(row.active, 1);
  assert.equal(sessionUser(db, token), null);
  await assert.rejects(resetPassword(db, 'nobody', 'new-password-1'), /No such user/);
  await assert.rejects(resetPassword(db, 'owner', 'short'), /10 characters/);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// A hash takes about 0.1 s on purpose (scrypt); done on the main thread it held up every other user for that long
// at each sign-in, failed ones included.
test('hashing and checking a password do not hold up the server', async () => {
  let ticks = 0;
  const timer = setInterval(() => ticks++, 1);
  const hash = await hashPassword('some-password-1');
  const ok = await verifyPassword('some-password-1', hash);
  const bad = await verifyPassword('other-password', hash);
  clearInterval(timer);
  assert.equal(ok, true);
  assert.equal(bad, false);
  assert.ok(ticks >= 3, `the event loop ran ${ticks} times meanwhile`);
  assert.equal(await verifyPassword('x', 'not-a-hash'), false);
});
