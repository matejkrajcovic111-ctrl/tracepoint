// Worker for the denser display (densify.ts): finds the neighbour pairs of one octree node off the main thread.
import { medianSpacing, neighbourPairs, SPREAD } from './densify';

type Request = { id: number; positions: Float32Array };
const scope = self as unknown as { onmessage: ((e: MessageEvent<Request>) => void) | null; postMessage(m: unknown, t?: Transferable[]): void };

scope.onmessage = (e) => {
  const { id, positions } = e.data;
  const spacing = medianSpacing(positions);
  const pairs = spacing > 0 ? neighbourPairs(positions, SPREAD * spacing) : new Uint32Array(0);
  scope.postMessage({ id, pairs }, [pairs.buffer]);
};
