// Scan uploads that keep running after their dialog is closed. The Projekt panel lists them (with progress) above
// the scans; a click opens the details. An upload lives as long as the page: leaving the page asks first.
import { api, type Scan, type ScanKind } from './api';
import { t } from './i18n';
import { Rate } from './progress';
import { batches, poseLinesOnly, type PhotoSet } from './photoset';
import { diskBusy } from './uploadgate';

export type UploadState = 'waiting' | 'uploading' | 'saving' | 'done' | 'failed' | 'cancelled';

export interface Upload {
  id: number;
  projectId: number;
  name: string;
  kind: ScanKind;
  files: { name: string; size: number }[];
  total: number;
  loaded: number;
  /** Bytes per second, or null while unknown. */
  speed: number | null;
  /** Seconds left, or null while unknown. */
  secondsLeft: number | null;
  state: UploadState;
  error: string | null;
  scan: Scan | null;
  started: number;
  /** A scan's photos (after the scan, or added later), not the scan itself. */
  photos?: boolean;
  /** Photos held back until the scans are uploaded and converted (the disk cannot do both well). */
  heldBack?: boolean;
  cancel(): void;
}

const uploads: Upload[] = [];
const listeners = new Set<() => void>();
let nextId = 1;
let queued = false;

/** Tell listeners, at most once per animation frame (progress events come fast). */
function changed() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; for (const fn of listeners) fn(); });
}

export function onUploadsChanged(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); }

export function uploadsFor(projectId: number): Upload[] {
  return uploads.filter((u) => u.projectId === projectId);
}

/** Forget a finished, failed or cancelled upload. */
export function dismissUpload(id: number) {
  const i = uploads.findIndex((u) => u.id === id && u.state !== 'waiting' && u.state !== 'uploading' && u.state !== 'saving');
  if (i >= 0) { uploads.splice(i, 1); changed(); }
}

export function startUpload(projectId: number, meta: { name: string; kind: ScanKind; files: File[] }, onDone: (scan: Scan) => void): Upload {
  const form = new FormData();
  form.append('name', meta.name);
  form.append('kind', meta.kind);
  for (const f of meta.files) form.append('files', f, f.name);
  const abort = new AbortController();
  const rate = new Rate();
  const u: Upload = {
    id: nextId++, projectId, name: meta.name || meta.files[0]?.name || t('scans.defaultName'), kind: meta.kind,
    files: meta.files.map((f) => ({ name: f.name, size: f.size })),
    total: meta.files.reduce((a, f) => a + f.size, 0), loaded: 0, speed: null, secondsLeft: null,
    state: 'uploading', error: null, scan: null, started: Date.now(),
    cancel: () => abort.abort(),
  };
  uploads.push(u);
  changed();
  api.uploadScan(projectId, form, (f, loaded, total) => {
    rate.add(performance.now(), loaded);
    u.loaded = loaded;
    u.total = total;
    u.speed = rate.speed;
    u.secondsLeft = rate.secondsLeft(total);
    // Everything sent: the server is still writing and checking the files.
    if (f >= 1) u.state = 'saving';
    changed();
  }, abort.signal).then((scan) => {
    u.state = 'done';
    u.scan = scan;
    changed();
    onDone(scan);
  }, (e: Error) => {
    u.state = abort.signal.aborted ? 'cancelled' : 'failed';
    u.error = abort.signal.aborted ? null : e.message;
    changed();
  });
  return u;
}

/** Photo batches: at most this many files and about this many bytes per request. */
const BATCH_FILES = 100;
const BATCH_BYTES = 64 * 1024 * 1024;


/** How often a held-back photo upload looks again whether the scans are done. */
const HOLD_RECHECK_MS = 5000;

/**
 * Wait until no scan is being uploaded, saved or converted (in this project), so photos never compete with them for
 * the server's disk. Asked before the index and before every batch: a scan added meanwhile pauses the photos.
 */
async function waitForQuietDisk(u: Upload, signal: AbortSignal) {
  for (;;) {
    if (signal.aborted) throw new Error('cancelled');
    let scans: { status: Scan['status'] }[] = [];
    try { scans = await api.scans(u.projectId); } catch { /* the server is busy or away: ask again soon */ scans = [{ status: 'queued' }]; }
    if (!diskBusy(uploads, scans)) break;
    if (!u.heldBack) { u.heldBack = true; u.state = 'waiting'; u.speed = null; u.secondsLeft = null; changed(); }
    await new Promise((r) => setTimeout(r, HOLD_RECHECK_MS));
  }
  if (u.heldBack || u.state !== 'uploading') { u.heldBack = false; u.state = 'uploading'; changed(); }
}

/** Photo uploads run one after another (several scans' photos at once would only share the line). */
let photoChain: Promise<unknown> = Promise.resolve();

/**
 * Upload a scan's photos in the background: the index, then the photos the server does not have yet, in batches
 * (at full size; a photo the server has only shrunk counts as missing). Started again with the same folder, it
 * only sends what is still missing. Waits while another photo upload runs.
 */
export function startPhotoUpload(projectId: number, scan: { id: number; name: string; kind: ScanKind }, set: PhotoSet, onDone?: () => void): Upload {
  const abort = new AbortController();
  const rate = new Rate();
  const u: Upload = {
    id: nextId++, projectId, name: `${scan.name} · ${t('photos.title')}`, kind: scan.kind, photos: true,
    files: [{ name: `${set.photos.size} ${t('photos.count')}`, size: set.bytes }],
    total: set.bytes, loaded: 0, speed: null, secondsLeft: null,
    state: 'waiting', error: null, scan: null, started: Date.now(),
    cancel: () => abort.abort(),
  };
  uploads.push(u);
  changed();
  const run = async () => {
    if (abort.signal.aborted) throw new Error('cancelled');
    await waitForQuietDisk(u, abort.signal);
    u.started = Date.now();
    const index = new FormData();
    if (set.kind === 'fisheye') index.append('traj', set.index.traj!, 'img_traj.csv');
    else {
      index.append('cameras', set.index.cameras!, 'cameras.txt');
      index.append('images', new Blob([poseLinesOnly(await set.index.images!.text())]), 'images.txt');
      index.append('map_config', set.index.mapConfig!, 'map_config.json');
    }
    const { missing } = await api.uploadPhotoIndex(scan.id, index);
    const todo = missing.flatMap((n) => { const f = set.photos.get(n); return f ? [{ n, f, size: f.size }] : []; });
    // What the server already has counts as sent (progress in the photos' sizes on this computer).
    let done = set.bytes - todo.reduce((a, x) => a + x.size, 0);
    u.loaded = done;
    changed();
    // The photos go as they are (full size: the sharpest the photo view can be).
    const prepare = async (batch: typeof todo) => {
      const form = new FormData();
      for (const x of batch) form.append('files', x.f, x.n);
      return form;
    };
    const list = batches(todo, BATCH_FILES, BATCH_BYTES);
    let next = list.length ? prepare(list[0]) : null;
    for (let i = 0; i < list.length; i++) {
      await waitForQuietDisk(u, abort.signal);
      const form = await next!;
      next = i + 1 < list.length ? prepare(list[i + 1]) : null;
      const bytes = list[i].reduce((a, x) => a + x.size, 0);
      await api.uploadPhotos(scan.id, form, (f) => {
        u.loaded = done + bytes * Math.min(1, f);
        rate.add(performance.now(), u.loaded);
        u.speed = rate.speed;
        u.secondsLeft = rate.secondsLeft(u.total);
        changed();
      }, abort.signal);
      done += bytes;
    }
    u.loaded = u.total;
    u.state = 'done';
    changed();
    onDone?.();
  };
  const job = photoChain.then(run).catch((e: Error) => {
    u.state = abort.signal.aborted ? 'cancelled' : 'failed';
    u.error = abort.signal.aborted ? null : e.message;
    changed();
  });
  photoChain = job;
  return u;
}

export const uploading = () => uploads.some((u) => u.state === 'waiting' || u.state === 'uploading' || u.state === 'saving');

addEventListener('beforeunload', (e) => {
  if (!uploading()) return;
  e.preventDefault();
  e.returnValue = ''; // the browser shows its own "leave site?" text
});
