// Choosing a scan's photos (photoset.ts): first the images folder of the scan's Lixel Studio result folder, then
// img_traj.csv beside it. Two small picks instead of one big folder, which the browser would have to list in full.
// A browser opens a file picker only on a click, so the second step is a button of its own.
import { api, type Scan } from './api';
import { fmtBytes, fmtInt, h, modal, toast } from './dom';
import { t } from './i18n';
import { checkPhotos, photosInFolder, readTraj, type Extent, type PhotoSet, type TrajPhoto } from './photoset';
import { startPhotoUpload } from './uploads';

/**
 * Opens the browser's file or folder picker; files once chosen (not called when cancelled). After a folder is chosen
 * the browser lists every file in it before the page gets any, which takes seconds for a big one: reading(true) says
 * that has begun (the page has its focus back, the dialog closed, nothing cancelled), reading(false) that it is over.
 */
function pick(opts: { folder?: boolean; accept?: string }, onPicked: (files: File[]) => void, reading: (on: boolean) => void = () => {}) {
  const input = h('input', { type: 'file', style: 'display:none', ...(opts.accept ? { accept: opts.accept } : {}) }) as HTMLInputElement;
  if (opts.folder) { input.webkitdirectory = true; input.multiple = true; }
  let over = false;
  // A cancelled dialog also gives the focus back, just before its cancel event: wait a moment before saying "reading".
  const onFocus = () => setTimeout(() => { if (!over) reading(true); }, 300);
  const end = () => { over = true; removeEventListener('focus', onFocus); input.remove(); reading(false); };
  input.addEventListener('change', () => { const files = [...(input.files ?? [])]; end(); if (files.length) onPicked(files); });
  input.addEventListener('cancel', end);
  addEventListener('focus', onFocus, { once: true });
  document.body.append(input);
  input.click();
}

const summary = (n: number, bytes: number) => `${fmtInt(n)} ${t('photos.count')}, ${fmtBytes(bytes)}`;

export interface PhotoChooser {
  element: HTMLElement;
  /** undefined: not chosen yet; else the photos, checked against the scan's extent as known now, or an error text. */
  result(): Promise<PhotoSet | undefined | { error: string }>;
}

/** One scan's photos in two steps. extent: the scan's extent when known (null: only the photo names are checked). */
export function photoChooser(extent: () => Promise<Extent | null>, onChange: () => void = () => {}): PhotoChooser {
  let folder: { photos: Map<string, File>; bytes: number } | null = null;
  let traj: { file: File; rows: TrajPhoto[] } | null = null;
  let error = '';
  let readingSince = 0; // while the browser lists the chosen folder: since when (ms)
  let tick = 0;
  const info = h('div', { class: 'dim photo-info' });
  const bar = h('div', { class: 'progress indeterminate', hidden: true }, h('div', { class: 'progress-fill' }));
  const trajBtn = h('button', { class: 'btn', type: 'button', hidden: true }, t('photos.chooseTraj')) as HTMLButtonElement;

  const check = async (): Promise<PhotoSet | undefined | { error: string }> => {
    if (error) return { error };
    if (!folder || !traj) return undefined;
    const problem = checkPhotos(traj.rows, folder.photos, await extent());
    if (problem) return { error: t(problem === 'mismatch' ? 'photos.mismatch' : 'photos.elsewhere') };
    return { traj: traj.file, photos: folder.photos, bytes: folder.bytes };
  };
  const draw = async () => {
    trajBtn.hidden = !folder;
    bar.hidden = !readingSince;
    if (readingSince) {
      info.className = 'dim photo-info';
      info.textContent = t('photos.reading').replace('{s}', String(Math.round((Date.now() - readingSince) / 1000)));
      return;
    }
    const r = await check();
    info.className = r && 'error' in r ? 'error-text photo-info' : 'dim photo-info';
    info.textContent = r && 'error' in r ? r.error
      : !folder ? t('photos.steps')
        : !traj ? `${summary(folder.photos.size, folder.bytes)}. ${t('photos.needTraj')}`
          : `${summary(folder.photos.size, folder.bytes)}, img_traj.csv ✓`;
    onChange();
  };
  const setTraj = async (file: File) => {
    if (file.name !== 'img_traj.csv') { error = t('photos.notTraj').replace('{file}', file.name); traj = null; return; }
    const rows = readTraj(await file.text());
    if (!rows.length) { error = t('photos.notTraj').replace('{file}', file.name); traj = null; return; }
    traj = { file, rows };
  };

  const reading = (on: boolean) => {
    clearInterval(tick);
    readingSince = on ? Date.now() : 0;
    if (on) tick = window.setInterval(() => void draw(), 1000);
    void draw();
  };
  const folderBtn = h('button', { class: 'btn', type: 'button', onclick: () => pick({ folder: true }, async (files) => {
    error = ''; folder = null; traj = null;
    const r = photosInFolder(files);
    if ('error' in r) error = t(r.error === 'several' ? 'photos.several' : 'photos.noneFound');
    else {
      folder = { photos: r.photos, bytes: r.bytes };
      if (r.traj) await setTraj(r.traj); // a whole result folder was chosen: img_traj.csv came with it
    }
    void draw();
  }, reading) }, t('photos.chooseImages'));
  trajBtn.addEventListener('click', () => pick({ accept: '.csv' }, async ([file]) => {
    error = '';
    await setTraj(file);
    void draw();
  }));
  void draw();
  return { element: h('div', { class: 'photo-chooser' }, h('div', { class: 'btn-pair' }, folderBtn, trajBtn), bar, info), result: check };
}

export interface PhotoPicker {
  element: HTMLElement;
  /** undefined: not answered yet; null: no photos; else the photos (or an error text). */
  value(): Promise<PhotoSet | null | undefined | { error: string }>;
}

/** "Do you have the photos for this scan?" in the scan upload dialog. extent: of the scan files chosen there. */
export function photoPicker(extent: () => Promise<Extent | null>): PhotoPicker {
  let answer: 'yes' | 'no' | undefined;
  const chooser = photoChooser(extent);
  const choice = h('div', { class: 'btn-pair' });
  const holder = h('div', {});
  const draw = () => {
    // Two plain buttons; the chosen answer is the highlighted one.
    const btn = (v: 'yes' | 'no') => h('button', { class: `btn${answer === v ? ' primary' : ''}`, type: 'button', 'aria-pressed': String(answer === v),
      onclick: () => { answer = v; draw(); } }, t(v === 'yes' ? 'photos.yes' : 'photos.no'));
    choice.replaceChildren(btn('yes'), btn('no'));
    holder.replaceChildren(...(answer === 'yes' ? [chooser.element] : []));
  };
  draw();
  return {
    element: h('div', {}, choice, holder),
    value: async () => (answer === 'no' ? null : answer === 'yes' ? chooser.result() : undefined),
  };
}

const extentOf = (s: Scan): Extent | null => (s.min && s.max ? { min: s.min, max: s.max } : null);

/**
 * Add photos (masters): a row for each scan (only: the camera button of one scan) with what the server already has;
 * choose the photos of the ones to send and upload them, one scan after another.
 */
export function openPhotosDialog(projectId: number, scans: Scan[], only: Scan | null, onUploaded: (scanName: string) => void) {
  const err = h('div', { class: 'error-text' });
  const go = h('button', { class: 'btn primary', disabled: true }, t('photos.upload')) as HTMLButtonElement;
  const rows = (only ? [only] : scans).map((scan) => {
    const stateText = h('span', {});
    const r = { scan, stateText, chooser: null as unknown as PhotoChooser, ready: false };
    r.chooser = photoChooser(async () => extentOf(scan), () => void r.chooser.result().then((x) => {
      r.ready = !!x && !('error' in x);
      update();
    }));
    return r;
  });
  const update = () => {
    const n = rows.filter((r) => r.ready).length;
    go.disabled = !n;
    go.textContent = n > 1 ? t('photos.uploadN').replace('{n}', String(n)) : t('photos.upload');
  };
  void api.photoSummary(projectId).then((res) => {
    for (const r of rows) {
      const c = res.scans.find((s) => s.scanId === r.scan.id);
      r.stateText.textContent = !c || !c.count ? '' : c.count === c.expected ? ` · ${t('photos.onServer')}`
        : ` · ${t('photos.partial').replace('{n}', fmtInt(c.count)).replace('{all}', fmtInt(c.expected))}`;
    }
  }, () => {});

  const d = modal({
    title: only ? `${t('photos.add')}: ${only.name}` : t('photos.add'),
    body: h('div', { class: 'photos-dialog' },
      h('div', { class: 'dim' }, t('photos.addAllHint')),
      h('div', { class: 'photo-sets' }, ...rows.map((r) => h('div', { class: 'photo-set' },
        h('div', { class: 'photo-set-main' }, h('div', { class: 'mono' }, r.scan.name, h('span', { class: 'faint' }, r.stateText)), r.chooser.element)))),
      err),
    actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.cancel')), go],
  });
  go.addEventListener('click', async () => {
    const todo: { scan: Scan; set: PhotoSet }[] = [];
    for (const r of rows.filter((x) => x.ready)) {
      const x = await r.chooser.result();
      if (!x) continue;
      if ('error' in x) { err.textContent = `${r.scan.name}: ${x.error}`; return; }
      todo.push({ scan: r.scan, set: x });
    }
    for (const x of todo) startPhotoUpload(projectId, x.scan, x.set, () => onUploaded(x.scan.name));
    if (todo.length) toast(t('scans.uploadStarted'));
    d.close();
  });
}
