// Where a worker lands when opening a project: workers work only inside their own areas (no whole-project view).
export type WorkerStart = { go: number } | { choose: number[] } | { none: true };

export function workerStart(areas: { id: number }[]): WorkerStart {
  if (areas.length === 1) return { go: areas[0].id };
  if (areas.length > 1) return { choose: areas.map((a) => a.id) };
  return { none: true };
}
