// tracepoint's own decoding of Brotli point clouds (PotreeConverter --encoding BROTLI) inside potree-core 2.0.17.
// potree-core's Brotli worker is about ten times too slow and leaves every point one unit (1 mm) off, so each
// cloud's worker pool hands out our stand-in instead: our workers decompress a node into DEFAULT records
// (shared/potree-brotli.js), then potree-core's own DEFAULT worker builds the geometry exactly as for DEFAULT data.

export const BROTLI = 'DECODER_WORKER_BROTLI';
export const DEFAULT = 'DECODER_WORKER';

export type Attr = { name: string; size: number };
type Handler = ((e: { data: unknown }) => void) | null;
export interface WorkerLike { onmessage: Handler; postMessage(msg: unknown, transfer?: Transferable[]): void }
export interface PoolLike {
  workers: Record<string, WorkerLike[]>;
  getWorker(type: string): WorkerLike;
  returnWorker(type: string, w: WorkerLike): void;
}
/** Turns one compressed node into DEFAULT records. */
export interface Decoder { decode(buffer: ArrayBuffer, attributes: Attr[], numPoints: number): Promise<ArrayBuffer> }

type NodeMsg = { buffer: ArrayBuffer; numPoints: number; name?: string } & Record<string, unknown>;

/**
 * potree-core names each geometry attribute after the scan's attribute; a shader cannot declare `gps-time`, so the
 * capture-time colouring (shaderfix.ts) reads it as `gpsTime`.
 */
function renameGpsTime(data: unknown) {
  const bufs = (data as { attributeBuffers?: Record<string, unknown> } | null)?.attributeBuffers;
  if (!bufs || !('gps-time' in bufs)) return;
  bufs.gpsTime = bufs['gps-time'];
  delete bufs['gps-time'];
}

/** Make this pool answer BROTLI requests with our decoder; everything else stays potree-core's. */
export function installBrotliDecoder(pool: PoolLike, attributes: Attr[], decoder: Decoder): void {
  const original = pool.getWorker.bind(pool);
  const standIn = (): WorkerLike => {
    const w: WorkerLike = {
      onmessage: null,
      postMessage(raw: unknown) {
        const msg = raw as NodeMsg;
        // PotreeConverter leaves some leaves with 0 points and 0 bytes: nothing to decompress (brotli would fail).
        if (!msg.numPoints || !msg.buffer.byteLength) { build({ ...msg, buffer: new ArrayBuffer(0), numPoints: 0 }); return; }
        decoder.decode(msg.buffer, attributes, msg.numPoints).then(
          (records) => build({ ...msg, buffer: records }),
          (err) => {
            console.error(`Point cloud node ${msg.name ?? ''} could not be decoded:`, err);
            build({ ...msg, buffer: new ArrayBuffer(0), numPoints: 0 }); // shown empty rather than loading forever
          });
      },
    };
    const build = (msg: NodeMsg) => {
      const d = original(DEFAULT);
      d.onmessage = (e) => { pool.returnWorker(DEFAULT, d); renameGpsTime(e.data); w.onmessage?.(e); };
      d.postMessage(msg, [msg.buffer]);
    };
    return w;
  };
  pool.getWorker = (type: string) => (type === BROTLI ? pool.workers[BROTLI].pop() ?? standIn() : original(type));
}

/**
 * How hard the viewer loads on this PC (`cores`: navigator.hardwareConcurrency): a decoder per core but one (the
 * page's own thread), and as many nodes in flight per scan and in all as the browser fetches from one server at once
 * over HTTP/1.1 (6), at least potree-core's 3.
 */
export function loadingLimits(cores: number): { decoders: number; nodes: number } {
  const c = cores >= 1 ? Math.floor(cores) : 2;
  return { decoders: Math.max(1, c - 1), nodes: Math.max(3, Math.min(6, c - 1)) };
}

/** A decoder over `count` workers, round robin; answers are matched to requests by id. */
export function createWorkerDecoder(makeWorker: () => WorkerLike, count: number): Decoder {
  let workers: WorkerLike[] | null = null;
  let next = 0, ids = 0;
  const waiting = new Map<number, { resolve: (b: ArrayBuffer) => void; reject: (e: Error) => void }>();
  const onAnswer = (e: { data: unknown }) => {
    const { id, buffer, error } = e.data as { id: number; buffer?: ArrayBuffer; error?: string };
    const p = waiting.get(id);
    if (!p) return;
    waiting.delete(id);
    if (error !== undefined || !buffer) p.reject(new Error(error ?? 'no data')); else p.resolve(buffer);
  };
  return {
    decode(buffer, attributes, numPoints) {
      workers ??= Array.from({ length: count }, () => { const w = makeWorker(); w.onmessage = onAnswer; return w; });
      const id = ++ids;
      const w = workers[next++ % workers.length];
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        w.postMessage({ id, buffer, attributes, numPoints }, [buffer]);
      });
    },
  };
}
