// When a scan shown in the view must be loaded again: it stayed ready but the server has a new octree version
// (re-encoded to Brotli, or converted again). Its address carries the version, so the reload gets the new files.

type ScanVersion = { status: string; convertedAt: string | null };

export function reloadNeeded(before: ScanVersion | undefined, now: ScanVersion): boolean {
  return !!before && before.status === 'ready' && now.status === 'ready' && before.convertedAt !== now.convertedAt;
}
