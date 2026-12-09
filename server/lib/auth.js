// Passwords (scrypt), sessions (random token in an HttpOnly cookie, only its hash stored),
// the one-time setup code for the first master account, and a simple login throttle.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { tx } from './db.js';
import { HttpError, text } from './http.js';

const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const COOKIE = 'tp_session';

/** scrypt off the main thread: a hash takes about 0.1 s on purpose, which held up every other user on it. */
const scrypt = (password, salt, length, opts) => new Promise((resolve, reject) => {
  crypto.scrypt(password, salt, length, opts, (err, key) => (err ? reject(err) : resolve(key)));
});

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, salt, hash] = parts;
  const expected = Buffer.from(hash, 'base64');
  const got = await scrypt(password, Buffer.from(salt, 'base64'), expected.length, {
    N: Number(N), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem,
  });
  return crypto.timingSafeEqual(got, expected);
}

/**
 * Checks a password against a hash that matches nothing, as long as a real check takes: signing in with an unknown
 * user name must not answer faster than with a wrong password (that would tell which names exist).
 */
const NO_USER = `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(32).toString('base64')}`;
export async function checkNoUser(password) {
  await verifyPassword(password, NO_USER);
  return false;
}

/** At least 10 characters, not containing the user name (when given). */
export function validatePassword(pw, username = '') {
  if (typeof pw !== 'string' || pw.length < 10) return 'Password must have at least 10 characters.';
  if (pw.length > 200) return 'Password is too long.';
  if (username && pw.toLowerCase().includes(String(username).toLowerCase())) return 'The password must not contain the user name.';
  return null;
}

export function validateUsername(name) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9._-]{2,40}$/.test(name)) {
    return 'User name: 2–40 characters, letters, digits, dot, dash or underscore.';
  }
  return null;
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function createSession(db, userId, days) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_used_at) VALUES (?, ?, ?, ?, ?)')
    .run(sha256(token), userId, now, now + days * 86400e3, now);
  return token;
}

const HOUR = 3600e3;

/**
 * The signed-in user of a session token, or null: unknown, past its end, the account switched off, or unused for
 * idleDays (TP_SESSION_IDLE_DAYS). Using it keeps it going (written at most once an hour).
 */
export function sessionUser(db, token, { idleDays = 7 } = {}) {
  if (!token) return null;
  const hash = sha256(token);
  const row = db.prepare(`
    SELECT u.id, u.username, u.display_name, u.role, u.active, s.expires_at, s.created_at, s.last_used_at
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`).get(hash);
  const now = Date.now();
  if (!row || row.expires_at < now || !row.active) return null;
  const used = row.last_used_at ?? row.created_at;
  if (now - used > idleDays * 86400e3) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash);
    return null;
  }
  if (now - used > HOUR) db.prepare('UPDATE sessions SET last_used_at = ? WHERE token_hash = ?').run(now, hash);
  return { id: row.id, username: row.username, displayName: row.display_name, role: row.role };
}

export function deleteSession(db, token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

export function deleteUserSessions(db, userId) {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

/**
 * Sets a user's password on the server (tools/reset-password.mjs), for when no master can sign in: the account is
 * made active again and signed out everywhere. User names ignore case.
 */
export async function resetPassword(db, username, password) {
  const err = validatePassword(password, username);
  if (err) throw new Error(err);
  const row = db.prepare('SELECT id, username, role FROM users WHERE username = ?').get(String(username));
  if (!row) throw new Error('No such user.');
  db.prepare('UPDATE users SET password_hash = ?, active = 1 WHERE id = ?').run(await hashPassword(password), row.id);
  deleteUserSessions(db, row.id);
  return { id: row.id, username: row.username, role: row.role };
}

export function pruneSessions(db) {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) {
      const k = part.slice(0, i).trim();
      try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore bad cookie */ }
    }
  }
  return out;
}

export function sessionCookie(token, { days, secure }) {
  const attrs = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.round(days * 86400)}`];
  if (secure) attrs.push('Secure');
  return attrs.join('; ');
}

export function clearCookie({ secure }) {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

/** The setup code exists only while there is no user. Returns the code (creating it if needed) or null. */
export function ensureSetupCode(db, file) {
  const users = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (users > 0) {
    fs.rmSync(file, { force: true });
    return null;
  }
  if (fs.existsSync(file)) {
    const code = fs.readFileSync(file, 'utf8').trim();
    if (/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) return code;
  }
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const pick = () => Array.from(crypto.randomBytes(4), (b) => alphabet[b % alphabet.length]).join('');
  const code = `${pick()}-${pick()}`;
  fs.writeFileSync(file, code + '\n', { mode: 0o600 });
  return code;
}

/**
 * Makes the first master account: by the web first-run page (after its setup code) and by the installer
 * (tools/create-master.mjs). Only while there is no account; removes the setup code file. Errors are HttpErrors:
 * 400 code 'invalid' for a bad name or password, 409 code 'exists' once an account exists.
 */
export async function createFirstMaster(db, { username, displayName, password }, setupCodeFile) {
  const invalid = (msg) => { throw new HttpError(400, msg, 'invalid'); };
  const exists = () => { throw new HttpError(409, 'tracepoint is already set up.', 'exists'); };
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (count()) exists();
  let name; let shown;
  try {
    name = text(username, { field: 'User name', max: 40 });
    shown = text(displayName || '', { field: 'Name', max: 80, required: false }) || name;
  } catch (e) { invalid(e.message); }
  const err = validateUsername(name) || validatePassword(password, name);
  if (err) invalid(err);
  const hash = await hashPassword(password);
  const id = tx(db, () => {
    if (count()) exists();
    return Number(db.prepare(`INSERT INTO users (username, display_name, role, password_hash) VALUES (?, ?, 'master', ?)`)
      .run(name, shown, hash).lastInsertRowid);
  });
  if (setupCodeFile) fs.rmSync(setupCodeFile, { force: true });
  return { id, username: name, displayName: shown, role: 'master' };
}

export function codesMatch(a, b) {
  const x = Buffer.from(String(a).trim().toUpperCase());
  const y = Buffer.from(String(b).trim().toUpperCase());
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** At most `limit` failures per key within `windowMs`. */
export function createThrottle({ limit = 10, windowMs = 10 * 60e3 } = {}) {
  const fails = new Map();
  const live = (key) => {
    const now = Date.now();
    const list = (fails.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length) fails.set(key, list); else fails.delete(key);
    return list;
  };
  return {
    blocked: (key) => live(key).length >= limit,
    fail: (key) => fails.set(key, [...live(key), Date.now()]),
    reset: (key) => fails.delete(key),
  };
}
