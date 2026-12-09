// Make the first master account; the installer runs it (as the service user) after asking in the terminal, so no
// setup code is needed. Reads three lines on stdin, never arguments (the password must not show in `ps`):
//   user name, name (empty = the user name), password
// Exit 0 = created, 2 = name or password refused (reason on stderr), 3 = an account exists already, 1 = failed.
// The data folder comes from TP_HOME (default /var/lib/tracepoint).
import path from 'node:path';
import { createFirstMaster } from '../server/lib/auth.js';
import { openDb } from '../server/lib/db.js';

const home = process.env.TP_HOME || '/var/lib/tracepoint';

let input = '';
for await (const chunk of process.stdin) input += chunk;
const [username = '', displayName = '', password = ''] = input.split('\n').map((l) => l.replace(/\r$/, ''));

const db = openDb(path.join(home, 'tracepoint.db'));
try {
  const u = await createFirstMaster(db, { username, displayName, password }, path.join(home, 'setup-code.txt'));
  console.log(`Created ${u.username}`);
} catch (e) {
  console.error(e.message);
  process.exitCode = e.code === 'invalid' ? 2 : e.code === 'exists' ? 3 : 1;
} finally {
  db.close();
}
