// One Volume / Area calculation (volume.js) off the main thread. The pending deletions come as rows (functions do not
// cross threads) and become keep tests here.
import { parentPort, workerData } from 'node:worker_threads';
import { deletionsKeep } from './deletions.js';
import { computeQuantity } from './volume.js';

const { dirs, pending, origin, classes, outline } = workerData;
try {
  const keeps = pending.map((rows) => (rows.length ? deletionsKeep(rows, origin) : null));
  parentPort.postMessage({ result: await computeQuantity({ dirs, keeps, classes, outline }) });
} catch (err) {
  parentPort.postMessage({ error: err.message });
}
