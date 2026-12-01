// Choosing scan photos: a folder picker for Lixel Studio's result folders. Any level works: one scan's folder, the
// ResultData… folder above it, or a whole job (FINISHED\<job>) with many scans; each scan's photos are found inside
// and matched to the scan of the same name.
import { api, type Scan } from './api';
import { fmtBytes, fmtInt, h, modal, toast } from './dom';
import { t } from './i18n';
import { findPhotoSets, matchSets, type PhotoSet } from './photoset';
import { startPhotoUpload } from './uploads';

/** Open the browser's folder picker; the photo sets found inside (none when cancelled or without photos). */
function chooseFolder(onFound: (sets: PhotoSet[]) => void) {
  const input = h('input', { type: 'file', style: 'display:none' }) as HTMLInputElement;
  input.webkitdirectory = true;
  input.multiple = true;
  input.addEventListener('change', () => { onFound(findPhotoSets([...(input.files ?? [])])); input.remove(); });
  document.body.append(input);
  input.click();
}

const summary = (s: PhotoSet) => `${fmtInt(s.photos.size)} ${t('photos.count')}, ${fmtBytes(s.bytes)}`;

export interface PhotoPicker {
  element: HTMLElement;
  /** undefined: not answered yet; null: no photos; else the photos found for a scan of this name (or an error text). */
  value(scanName: string): PhotoSet | null | undefined | { error: string };
}

/** "Do you have the photos for this scan?" in the scan upload dialog. */
export function photoPicker(): PhotoPicker {
  let answer: 'yes' | 'no' | undefined;
  let sets: PhotoSet[] = [];
  const info = h('div', { class: 'dim', style: 'font-size:12px;min-height:18px;margin-top:4px' });
  const choice = h('div', { class: 'btn-pair' });
  const draw = () => {
    // Two plain buttons; the chosen answer is the highlighted one.
    const pick = (v: 'yes' | 'no') => {
      answer = v;
      if (v === 'yes') {
        chooseFolder((found) => {
          sets = found;
          info.className = found.length ? 'dim' : 'error-text';
          info.textContent = !found.length ? t('photos.noneFound')
            : found.length === 1 ? `${found[0].name}: ${summary(found[0])}`
              : t('photos.foundSeveral').replace('{n}', String(found.length));
        });
      } else { sets = []; info.textContent = ''; }
      draw();
    };
    const btn = (v: 'yes' | 'no') => h('button', { class: `btn${answer === v ? ' primary' : ''}`, type: 'button', 'aria-pressed': String(answer === v),
      onclick: () => pick(v) }, t(v === 'yes' ? 'photos.yes' : 'photos.no'));
    choice.replaceChildren(btn('yes'), btn('no'));
  };
  draw();
  return {
    element: h('div', {}, choice, info),
    value: (scanName) => {
      if (answer === 'no') return null;
      if (answer !== 'yes' || !sets.length) return undefined;
      const m = matchSets(sets, [{ id: 0, name: scanName }], { single: true }).find((x) => x.scanId === 0);
      return m ? m.set : { error: t('photos.wrongFolder').replace(/\{scan\}/g, scanName) };
    },
  };
}

/**
 * Add photos (masters): choose a folder, see which scans of the project its photos belong to (and what the server
 * already has), upload the ticked ones one after another. only: the camera button of one scan.
 */
export function openPhotosDialog(projectId: number, scans: Scan[], only: Scan | null, onUploaded: (scanName: string) => void) {
  const rows = h('div', { class: 'photo-sets' });
  const err = h('div', { class: 'error-text' });
  const go = h('button', { class: 'btn primary', disabled: true }, t('photos.upload')) as HTMLButtonElement;
  let picked: { set: PhotoSet; scan: Scan | null; tick: HTMLInputElement | null }[] = [];
  let counts = new Map<number, { count: number; expected: number }>();
  void api.photoSummary(projectId).then((r) => { counts = new Map(r.scans.map((s) => [s.scanId, s])); draw(); }, () => {});

  const draw = () => {
    rows.replaceChildren(...picked.map((p) => {
      const c = p.scan ? counts.get(p.scan.id) : undefined;
      const complete = !!c && c.expected === p.set.photos.size && c.count === c.expected;
      const state = !p.scan ? t('photos.noScan')
        : complete ? t('photos.onServer')
          : c && c.count ? t('photos.partial').replace('{n}', fmtInt(c.count)).replace('{all}', fmtInt(c.expected)) : '';
      if (p.tick && p.tick.dataset.init !== '1') { p.tick.checked = !!p.scan && !complete; p.tick.dataset.init = '1'; }
      return h('label', { class: `photo-set${p.scan ? '' : ' off'}` },
        p.tick ?? h('span', {}),
        h('div', { class: 'photo-set-main' },
          h('div', { class: 'mono' }, p.set.name),
          h('div', { class: 'faint' }, `${p.scan ? `→ ${p.scan.name}` : ''}${p.scan ? ' · ' : ''}${summary(p.set)}${state ? ` · ${state}` : ''}`)));
    }));
    go.disabled = !picked.some((p) => p.tick?.checked);
    const n = picked.filter((p) => p.tick?.checked).length;
    go.textContent = n > 1 ? t('photos.uploadN').replace('{n}', String(n)) : t('photos.upload');
  };

  const choose = () => chooseFolder((sets) => {
    err.textContent = '';
    const targets = only ? [only] : scans;
    const matched = matchSets(sets, targets, { single: !!only });
    picked = (only ? matched.filter((m) => m.scanId === only.id) : matched).map((m) => {
      const scan = targets.find((s) => s.id === m.scanId) ?? null;
      const tick = scan ? h('input', { type: 'checkbox' }) as HTMLInputElement : null;
      tick?.addEventListener('change', () => draw());
      return { set: m.set, scan, tick };
    });
    if (!sets.length) err.textContent = t('photos.noneFound');
    else if (only && !picked.length) err.textContent = t('photos.wrongFolder').replace(/\{scan\}/g, only.name);
    draw();
  });

  const d = modal({
    title: only ? `${t('photos.add')}: ${only.name}` : t('photos.add'),
    body: h('div', { class: 'photos-dialog' },
      h('button', { class: 'btn', type: 'button', onclick: choose }, t('photos.chooseFolderBtn')),
      rows, err),
    actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.cancel')), go],
  });
  go.addEventListener('click', () => {
    const todo = picked.filter((p) => p.scan && p.tick?.checked);
    for (const p of todo) startPhotoUpload(projectId, p.scan!, p.set, () => onUploaded(p.scan!.name));
    if (todo.length) toast(t('scans.uploadStarted'));
    d.close();
  });
}
