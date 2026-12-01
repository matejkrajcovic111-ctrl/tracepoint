// Decoder worker for Brotli point cloud nodes (see brotlipool.ts): decompress with brotli-dec-wasm (Chrome has no
// native Brotli DecompressionStream), then turn the columns into DEFAULT records, positions corrected.
import init, { brotli_dec } from 'brotli-dec-wasm/web';
import wasmUrl from 'brotli-dec-wasm/web/bg.wasm?url';
import { brotliToRecords } from '../../../shared/potree-brotli.js';

type Request = { id: number; buffer: ArrayBuffer; attributes: { name: string; size: number }[]; numPoints: number };
const scope = self as unknown as { onmessage: ((e: MessageEvent<Request>) => void) | null; postMessage(m: unknown, t?: Transferable[]): void };

const ready = init({ module_or_path: wasmUrl });

scope.onmessage = async (e) => {
  const { id, buffer, attributes, numPoints } = e.data;
  try {
    await ready;
    const records = brotliToRecords(brotli_dec(new Uint8Array(buffer)), attributes, numPoints);
    scope.postMessage({ id, buffer: records.buffer }, [records.buffer]);
  } catch (err) {
    scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
