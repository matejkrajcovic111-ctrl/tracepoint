// The same scan twice in a project (the server refuses it too, but only after the upload): a scan of the same name,
// any case, or the same file (name and size) already uploaded under another name.
interface Known { name: string; sourceFiles?: { name: string; bytes: number }[] }

export function findDuplicate(scans: Known[], name: string, files: { name: string; size: number }[]): { scan: string; file: string | null } | null {
  const key = (v: string) => v.trim().toLowerCase();
  for (const s of scans) {
    if (key(name) && key(s.name) === key(name)) return { scan: s.name, file: null };
    const same = files.find((f) => (s.sourceFiles ?? []).some((x) => x.name === f.name && x.bytes === f.size));
    if (same) return { scan: s.name, file: same.name };
  }
  return null;
}
