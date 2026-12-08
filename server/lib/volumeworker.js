// One Volume / Area or Contours calculation (volume.js) off the main thread. The pending deletions come as rows
// (functions do not cross threads) and become keep tests here.
import { parentPort, workerData } from 'node:worker_threads';
import { deletionsKeep } from './deletions.js';
import { computeContours, computeQuantity } from './volume.js';

const { task, dirs, pending, origin, classes, outline, interval } = workerData;
try {
  const keeps = pending.map((rows) => (rows.length ? deletionsKeep(rows, origin) : null));
  const result = task === 'contours'
    ? await computeContours({ dirs, keeps, outline, interval }) // ground only, whatever classes are shown
    : await computeQuantity({ dirs, keeps, classes, outline });
  parentPort.postMessage({ result });
} catch (err) {
  parentPort.postMessage({ error: err.message });
}
