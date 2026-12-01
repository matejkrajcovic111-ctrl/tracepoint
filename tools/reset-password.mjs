// Set a user's password on the server, e.g. when no master can sign in any more (docs/INSTALL.md).
// Asks for the new password (or reads it from stdin), so it never shows up in the shell history.
//   sudo -u tracepoint /opt/tracepoint/node/bin/node /opt/tracepoint/app/tools/reset-password.mjs <user name>
// The data folder comes from TP_HOME (default /var/lib/tracepoint).
import path from 'node:path';
import readline from 'node:readline';
import { resetPassword } from '../server/lib/auth.js';
import { openDb } from '../server/lib/db.js';

const username = process.argv[2];
if (!username) {
  console.error('usage: node tools/reset-password.mjs <user name>');
  process.exit(2);
}
const home = process.env.TP_HOME || '/var/lib/tracepoint';

async function ask(prompt) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
  if (process.stdin.isTTY) {
    // Hide the typed characters.
    rl._writeToOutput = (s) => { if (s.includes(prompt)) process.stdout.write(prompt); };
  }
  const answer = await new Promise((resolve) => rl.question(prompt, resolve));
  rl.close();
  if (process.stdin.isTTY) process.stdout.write('\n');
  return answer;
}

const pw = await ask('New password: ');
if (process.stdin.isTTY && (await ask('Again: ')) !== pw) {
  console.error('The two passwords differ; nothing changed.');
  process.exit(1);
}
const db = openDb(path.join(home, 'tracepoint.db'));
try {
  const u = await resetPassword(db, username, pw);
  console.log(`Password of ${u.username} (${u.role}) changed; the account is active and signed out everywhere.`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  db.close();
}
