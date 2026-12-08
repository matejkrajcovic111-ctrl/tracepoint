// potree-core asks its worker pool for a BROTLI decoder per node; tracepoint answers with its own: our worker
// decompresses into DEFAULT records, then potree-core's DEFAULT worker builds the geometry exactly as today.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BROTLI, DEFAULT, createWorkerDecoder, installBrotliDecoder, loadingLimits, type Decoder, type PoolLike, type WorkerLike } from '../src/viewer/brotlipool.ts';

const ATTRS = [{ name: 'position', size: 12 }, { name: 'rgb', size: 6 }];

/** A pool like potree-core's: pops a free worker or makes one; returnWorker puts it back. */
function fakePool() {
  const made: Record<string, number> = { [BROTLI]: 0, [DEFAULT]: 0 };
  const posted: unknown[] = [];
  const pool: PoolLike = {
    workers: { [BROTLI]: [], [DEFAULT]: [] },
    getWorker(type: string) {
      const free = this.workers[type].pop();
      if (free) return free;
      made[type]++;
      const w: WorkerLike = {
        onmessage: null,
        postMessage(msg: unknown) { posted.push(msg); queueMicrotask(() => w.onmessage?.({ data: { built: msg } })); },
      };
      return w;
    },
    returnWorker(type: string, w: WorkerLike) { this.workers[type].push(w); },
  };
  return { pool, made, posted };
}

const decoder = (log: unknown[]): Decoder => ({
  async decode(buffer, attributes, numPoints) { log.push({ bytes: buffer.byteLength, attributes, numPoints }); return new ArrayBuffer(18 * numPoints); },
});

const ask = (w: WorkerLike, msg: Record<string, unknown>) => new Promise<{ data: unknown }>((resolve) => {
  w.onmessage = resolve as (e: { data: unknown }) => void;
  w.postMessage(msg, [msg.buffer as ArrayBuffer]);
});

test('BROTLI requests go through our decoder, then a DEFAULT worker', async () => {
  const { pool, made, posted } = fakePool();
  const log: unknown[] = [];
  installBrotliDecoder(pool, ATTRS, decoder(log));
  const msg = { name: 'r', numPoints: 2, buffer: new ArrayBuffer(7), scale: [0.001, 0.001, 0.001] };
  const reply = await ask(pool.getWorker(BROTLI), msg);
  assert.deepEqual(log, [{ bytes: 7, attributes: ATTRS, numPoints: 2 }]);
  assert.equal(made[BROTLI], 0, 'potree-core made no Brotli worker of its own');
  assert.equal(made[DEFAULT], 1);
  const forwarded = posted[0] as { name: string; buffer: ArrayBuffer; numPoints: number };
  assert.equal(forwarded.name, 'r');
  assert.equal(forwarded.buffer.byteLength, 36, 'the DEFAULT worker gets the decoded records');
  assert.deepEqual(reply.data, { built: forwarded });
});

test('DEFAULT requests are untouched', () => {
  const { pool, made } = fakePool();
  installBrotliDecoder(pool, ATTRS, decoder([]));
  pool.getWorker(DEFAULT);
  assert.equal(made[DEFAULT], 1);
});

test('the DEFAULT worker goes back to the pool', async () => {
  const { pool } = fakePool();
  installBrotliDecoder(pool, ATTRS, decoder([]));
  await ask(pool.getWorker(BROTLI), { numPoints: 1, buffer: new ArrayBuffer(3) });
  assert.equal(pool.workers[DEFAULT].length, 1);
});

test('the wrapper is reused after returnWorker', async () => {
  const { pool } = fakePool();
  installBrotliDecoder(pool, ATTRS, decoder([]));
  const w = pool.getWorker(BROTLI);
  pool.returnWorker(BROTLI, w);
  assert.equal(pool.getWorker(BROTLI), w);
});

test('a node that cannot be decoded loads empty instead of hanging', async () => {
  const { pool, posted } = fakePool();
  installBrotliDecoder(pool, ATTRS, { decode: async () => { throw new Error('bad'); } });
  const errors: unknown[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => errors.push(a);
  try {
    await ask(pool.getWorker(BROTLI), { name: 'r7', numPoints: 5, buffer: new ArrayBuffer(3) });
  } finally { console.error = orig; }
  const forwarded = posted[0] as { numPoints: number; buffer: ArrayBuffer };
  assert.equal(forwarded.numPoints, 0);
  assert.equal(forwarded.buffer.byteLength, 0);
  assert.equal(errors.length, 1);
});

test('the worker decoder spreads requests and matches answers by id', async () => {
  const workers: { onmessage: ((e: { data: unknown }) => void) | null; got: { id: number; numPoints: number }[]; postMessage(m: { id: number; numPoints: number }): void }[] = [];
  const make = () => {
    const w = {
      onmessage: null as ((e: { data: unknown }) => void) | null, got: [] as { id: number; numPoints: number }[],
      postMessage(m: { id: number; numPoints: number }) { w.got.push(m); },
    };
    workers.push(w);
    return w;
  };
  const dec = createWorkerDecoder(make, 2);
  const a = dec.decode(new ArrayBuffer(1), ATTRS, 1), b = dec.decode(new ArrayBuffer(1), ATTRS, 2);
  assert.deepEqual(workers.map((w) => w.got.length), [1, 1]);
  const [ma] = workers[0].got, [mb] = workers[1].got;
  workers[1].onmessage!({ data: { id: mb.id, buffer: new ArrayBuffer(36) } });
  workers[0].onmessage!({ data: { id: ma.id, error: 'broken' } });
  assert.equal((await b).byteLength, 36);
  await assert.rejects(a, /broken/);
});

test('an empty node (0 points, 0 bytes, as PotreeConverter leaves some) is built empty without decoding', async () => {
  const { pool, posted } = fakePool();
  const log: unknown[] = [];
  installBrotliDecoder(pool, ATTRS, { async decode() { log.push('decode'); throw new Error('Brotli decompress failed'); } });
  const errors: unknown[] = [];
  const orig = console.error; console.error = (...a: unknown[]) => { errors.push(a); };
  try {
    await ask(pool.getWorker(BROTLI), { name: 'r064604', numPoints: 0, buffer: new ArrayBuffer(0) });
  } finally { console.error = orig; }
  assert.deepEqual(log, [], 'nothing to decompress');
  assert.deepEqual(errors, [], 'and nothing reported');
  assert.equal((posted[0] as { numPoints: number }).numPoints, 0);
});

test('the built node names gps-time gpsTime, which a shader can declare', async () => {
  const { pool } = fakePool();
  const time = { buffer: new ArrayBuffer(8), attribute: { name: 'gps-time' } };
  const rgba = { buffer: new ArrayBuffer(8) };
  pool.workers[DEFAULT].push({
    onmessage: null,
    postMessage() { queueMicrotask(() => this.onmessage?.({ data: { attributeBuffers: { 'gps-time': time, rgba } } })); },
  });
  installBrotliDecoder(pool, ATTRS, decoder([]));
  const reply = await ask(pool.getWorker(BROTLI), { name: 'r', numPoints: 1, buffer: new ArrayBuffer(3) });
  const bufs = (reply.data as { attributeBuffers: Record<string, unknown> }).attributeBuffers;
  assert.deepEqual(Object.keys(bufs).sort(), ['gpsTime', 'rgba']);
  assert.equal(bufs.gpsTime, time);
});

test('loading limits follow the PC: a decoder per core but one, nodes in flight up to what HTTP/1.1 fetches at once', () => {
  assert.deepEqual(loadingLimits(2), { decoders: 1, nodes: 3 });
  assert.deepEqual(loadingLimits(4), { decoders: 3, nodes: 3 });
  assert.deepEqual(loadingLimits(8), { decoders: 7, nodes: 6 });
  assert.deepEqual(loadingLimits(32), { decoders: 31, nodes: 6 });
  assert.deepEqual(loadingLimits(0), { decoders: 1, nodes: 3 }); // the browser does not tell: as for two cores
});
