// After moving a data folder (TP_HOME), point the scans' uploaded-file paths at the new place.
// The server must be stopped. Used by install.sh (TP_IMPORT_FROM).
//   node tools/relocate-data.mjs <old data folder> <new data folder>
import path from 'node:path';
import { openDb } from '../server/lib/db.js';
import { relocateData } from '../server/lib/relocate.js';

const [oldHome, newHome] = process.argv.slice(2);
if (!oldHome || !newHome) {
  console.error('usage: node tools/relocate-data.mjs <old data folder> <new data folder>');
  process.exit(2);
}
const db = openDb(path.join(newHome, 'tracepoint.db'));
const n = relocateData(db, oldHome, newHome);
db.close();
console.log(`Moved the file paths of ${n} scan(s) from ${oldHome} to ${newHome}.`);
