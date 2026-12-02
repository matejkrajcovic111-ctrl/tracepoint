// Project panel: the project's scans grouped by type, with visibility, status, zoom, rename, delete,
// retry and the upload dialog (master).
import { backgroundProgress, fmtDuration, parseProgress, type Progress } from '../progress';
import { dismissUpload, onUploadsChanged, startPhotoUpload, startUpload, uploadsFor, type Upload } from '../uploads';
import { openPhotosDialog, photoPicker } from '../photopicker';
import { LAS_HEADER_BYTES, lasExtent, type Extent } from '../photoset';
import { findDuplicate } from '../scandupes';
import { Camera, Eye, EyeOff, Focus, MoreHorizontal, Plus, RotateCcw, Upload as UploadIcon, X } from 'lucide';
import { api, type Project, type Scan, type ScanKind, type User } from '../api';
import { ask, field, fmtBytes, fmtInt, h, icon, iconButton, modal, toast } from '../dom';
import { getLang, t, type Key } from '../i18n';
import { localizeServerMessage } from '../servermsg';
import { reloadNeeded } from './scanreload';
import type { PointView } from '../viewer/pointview';
import { replaceKeepingScroll } from '../keepscroll';

const KINDS: ScanKind[] = ['drone', 'slam', 'terrestrial', 'other'];
const STATUS_BADGE = { queued: '', converting: 'warn', ready: 'ok', failed: 'danger' } as const;

export class ScansPanel {
  readonly element = h('div', { class: 'panel scans-panel' });
  private scans: Scan[] = [];
  private hidden = new Set<number>();
  private progress = new Map<number, string>();
  /** Photos per scan on the server (count) and in its index (expected). */
  private photoCounts = new Map<number, { count: number; expected: number }>();

  /** Re-render hooks of open details dialogs. */
  private detailListeners = new Set<() => void>();

  constructor(private project: Project, private user: User, private view: () => PointView | null) {
    onUploadsChanged(() => { this.render(); this.notifyDetails(); });
    addEventListener('tp-photos-changed', () => void this.loadPhotoCounts());
  }

  private async loadPhotoCounts() {
    if (this.user.role !== 'master') return; // the counts are for masters (the server answers them only)
    try {
      const r = await api.photoSummary(this.project.id);
      this.photoCounts = new Map(r.scans.map((s) => [s.scanId, { count: s.count, expected: s.expected }]));
      this.render();
    } catch { /* the list shows without photo counts */ }
  }

  /** Add photos (masters): to one scan (its camera button), or to every scan whose photos are in the folder chosen. */
  private openAddPhotos(only: Scan | null) {
    openPhotosDialog(this.project.id, this.scans.filter((s) => s.status === 'ready'), only, photosChanged);
  }

  private notifyDetails() { for (const fn of this.detailListeners) fn(); }

  /** In an area view only the scans reaching the area (a master's list holds every scan of the project). */
  private only: (s: Scan) => boolean = () => true;
  setOnly(fn: (s: Scan) => boolean) { this.only = fn; }
  /** Each list read gets a number; an older answer arriving after a newer one is dropped. */
  private listSeq = 0;

  /** Load the scans (a worker: those touching their areas) into the view; fit: frame them all. Returns how many are
   *  ready. */
  async load({ fit = true } = {}): Promise<number> {
    this.listSeq++;
    this.scans = (await api.scans(this.project.id)).filter(this.only);
    this.render();
    void this.loadPhotoCounts();
    const view = this.view();
    const ready = this.scans.filter((s) => s.status === 'ready');
    if (!view) return ready.length;
    const results = await Promise.allSettled(ready.map((s) => view.addScan(s)));
    for (const r of results) if (r.status === 'rejected') toast(String(r.reason?.message ?? r.reason), 'error');
    if (fit) view.fitAll();
    return ready.length;
  }

  /** Read the list again and bring the view in line: new scans in, gone ones out, rebuilt ones reloaded (an area
   *  view, which hears of its scans only as "area changed"). */
  async sync() {
    let list: Scan[];
    const seq = ++this.listSeq;
    try { list = (await api.scans(this.project.id)).filter(this.only); } catch { return; }
    if (seq !== this.listSeq) return;
    const ids = new Set(list.map((s) => s.id));
    for (const s of this.scans) if (!ids.has(s.id)) this.view()?.removeScan(s.id);
    const before = new Map(this.scans.map((s) => [s.id, s]));
    this.scans = list;
    for (const s of list) this.applyToView(before.get(s.id), s);
    this.notifyDetails();
    this.render();
  }

  /** Put one scan's new state into the view. */
  private applyToView(before: Scan | undefined, s: Scan) {
    const view = this.view();
    // Still ready, but a new octree (re-encoded): load it again from its new address.
    if (reloadNeeded(before, s) && view?.hasScan(s.id)) view.removeScan(s.id);
    // Not ready any more (rebuilding after a cleaning, re-converting): take the old octree out of the view,
    // so the new one loads fresh when it is ready.
    if (s.status !== 'ready' && view?.hasScan(s.id)) view.removeScan(s.id);
    // Kept while converting, and while a ready scan gets its normals in the background.
    if (s.status !== 'converting' && !s.background) this.progress.delete(s.id);
    if (s.status === 'ready' && view && !view.hasScan(s.id)) view.addScan(s).catch((e) => toast(e.message, 'error'));
  }

  /** Apply a live update for one scan. */
  async refreshScan(id: number) {
    try {
      const s = await api.scan(id);
      if (!this.only(s)) return;
      const i = this.scans.findIndex((x) => x.id === id);
      const before = i >= 0 ? this.scans[i] : undefined;
      if (i >= 0) this.scans[i] = s; else this.scans.push(s);
      this.applyToView(before, s);
      this.notifyDetails();
      this.render();
    } catch { /* gone or not visible */ }
  }

  /** Current scans by id (name, status) for other parts of the workspace. */
  scansById(): Map<number, Scan> { return new Map(this.scans.map((x) => [x.id, x])); }

  removeScan(id: number) {
    this.scans = this.scans.filter((s) => s.id !== id);
    this.view()?.removeScan(id);
    this.render();
  }

  setProgress(id: number, line: string) {
    const p = parseProgress(line);
    if (!p) return;
    const text = progressText(p);
    if (this.progress.get(id) === text) return;
    this.progress.set(id, text);
    this.render();
    this.notifyDetails();
  }

  render() {
    const master = this.user.role === 'master';
    const head = h('div', { class: 'panel-toolbar' },
      h('span', { class: 'panel-title' }, `${t('project.scans')} · ${this.scans.length}`),
      h('div', { class: 'spacer' }),
      master ? h('button', { class: 'btn sm master', type: 'button', title: t('photos.addAllHint'), onclick: () => this.openAddPhotos(null) }, icon(Camera, 14), t('photos.addAll')) : null,
      master ? h('button', { class: 'btn sm primary master', type: 'button', onclick: () => this.openUpload() }, icon(Plus, 14), t('scans.add')) : null);

    const ups = uploadsFor(this.project.id);
    const upGroup = ups.length ? h('div', { class: 'tree-group' },
      h('div', { class: 'tree-group-head' }, t('scans.uploads'), h('span', { class: 'faint' }, String(ups.length))),
      ...ups.map((u) => this.uploadRow(u))) : null;
    if (!this.scans.length && !upGroup) {
      replaceKeepingScroll(this.element, head, h('div', { class: 'panel-empty' }, t(master ? 'scans.none' : 'scans.noneWorker')));
      return;
    }
    const groups = KINDS.map((kind) => {
      const list = this.scans.filter((s) => s.kind === kind);
      if (!list.length) return null;
      return h('div', { class: 'tree-group' },
        h('div', { class: 'tree-group-head' }, t(`scans.kind.${kind}` as Key), h('span', { class: 'faint' }, String(list.length))),
        ...list.map((s) => this.row(s)));
    });
    replaceKeepingScroll(this.element, head, h('div', { class: 'tree' }, upGroup, ...groups));
  }

  /** The status badge: converting with its progress, ready with its background normals (shading), else the status. */
  private statusText(s: Scan): string {
    const live = this.progress.get(s.id);
    if (s.status === 'converting' && live) return `${t('scans.status.converting')} ${live}`;
    if (s.status === 'ready') {
      const p = backgroundProgress(s.background);
      const running = live ?? (p ? progressText(p) : null);
      if (running) return `${t('scans.status.ready')} · ${t('scans.shading.running')}: ${running}`;
      if (s.background?.phase === 'waiting') return `${t('scans.status.ready')} · ${t('scans.shading.waiting')}`;
    }
    return t(`scans.status.${s.status}` as Key);
  }

  private row(s: Scan) {
    const visible = !this.hidden.has(s.id);
    const status = this.statusText(s);
    const toggle = iconButton(visible ? Eye : EyeOff, visible ? t('common.hide') : t('common.show'), () => {
      if (visible) this.hidden.add(s.id); else this.hidden.delete(s.id);
      this.view()?.setScanVisible(s.id, !visible);
      this.render();
    });
    if (s.status !== 'ready') toggle.disabled = true;
    return h('div', { class: `tree-row${visible ? '' : ' muted'}`, title: s.error ? localizeServerMessage(s.error, getLang()) : undefined },
      toggle,
      h('div', { class: 'tree-main clickable', title: t('scans.details'), onclick: () => this.openScanDetails(s.id) },
        h('div', { class: 'tree-label' }, s.name),
        h('div', { class: 'tree-sub' },
          h('span', { class: `badge ${STATUS_BADGE[s.status]}` }, status),
          s.pointCount ? h('span', { class: 'faint' }, `${fmtInt(s.pointCount)} ${t('scans.pts')}`) : h('span', { class: 'faint' }, fmtBytes(s.sourceBytes)),
          this.photoText(s.id))),
      s.status === 'ready' ? iconButton(Focus, t('scans.fit'), () => this.view()?.fitScan(s.id)) : null,
      s.status === 'failed' && this.user.role === 'master' ? iconButton(RotateCcw, t('scans.retry'), async () => {
        try { await api.retryScan(s.id); this.refreshScan(s.id); } catch (e) { toast((e as Error).message, 'error'); }
      }, 'master') : null,
      this.user.role === 'master' && s.status === 'ready' ? iconButton(Camera, t('photos.add'), () => this.openAddPhotos(s), 'master') : null,
      this.user.role === 'master' ? iconButton(MoreHorizontal, t('common.more'), () => this.openEdit(s), 'master') : null);
  }

  /** "1 234 photos" under a scan that has some ("312 / 1 234 photos" while an upload is unfinished). */
  private photoText(id: number) {
    const pc = this.photoCounts.get(id);
    if (!pc || !pc.expected) return null;
    const n = pc.count === pc.expected ? fmtInt(pc.count) : `${fmtInt(pc.count)} / ${fmtInt(pc.expected)}`;
    return h('span', { class: pc.count === pc.expected ? 'faint' : 'badge warn', title: t('photos.title') }, `${n} ${t('photos.count')}`);
  }

  private uploadText(u: Upload): string {
    const pct = u.total ? Math.floor((u.loaded / u.total) * 100) : 0;
    if (u.state === 'waiting') return u.heldBack ? t('photos.heldBack') : t('photos.waiting');
    if (u.state === 'uploading') return `${t('scans.uploading')} ${pct} %${u.speed ? ` · ${fmtBytes(u.speed)}/s` : ''}`;
    if (u.state === 'saving') return t('scans.uploadFinishing');
    if (u.state === 'done') return u.photos ? t('photos.uploaded') : t('scans.status.queued');
    if (u.state === 'cancelled') return t('scans.uploadCancelled');
    return t('scans.uploadFailed');
  }

  private uploadRow(u: Upload) {
    const pct = u.total ? (u.loaded / u.total) * 100 : 0;
    const active = u.state === 'waiting' || u.state === 'uploading' || u.state === 'saving';
    return h('div', { class: 'tree-row upload-row' },
      h('span', { class: 'tree-icon' }, icon(UploadIcon, 14)),
      h('div', { class: 'tree-main clickable', title: t('scans.details'), onclick: () => this.openUploadDetails(u.id) },
        h('div', { class: 'tree-label' }, u.name),
        h('div', { class: 'tree-sub' },
          h('span', { class: `badge ${u.state === 'failed' ? 'danger' : active ? 'warn' : ''}` }, this.uploadText(u)),
          u.secondsLeft !== null && u.state === 'uploading' ? h('span', { class: 'faint' }, `${t('scans.timeLeft')} ${fmtDuration(u.secondsLeft)}`) : null),
        active ? h('div', { class: 'progress thin' }, h('div', { class: 'progress-fill', style: `width:${pct.toFixed(1)}%` })) : null),
      active ? iconButton(X, t('scans.cancelUpload'), async () => { if (await ask(t('scans.cancelConfirm'), { ok: t('scans.cancelUpload'), danger: true })) u.cancel(); })
        : iconButton(X, t('common.close'), () => dismissUpload(u.id)));
  }

  /** Details of an upload; stays live while open. */
  private openUploadDetails(id: number) {
    const body = h('div', { class: 'details' });
    const cancel = h('button', { class: 'btn danger', style: 'margin-right:auto' }, t('scans.cancelUpload')) as HTMLButtonElement;
    const draw = () => {
      const u = uploadsFor(this.project.id).find((x) => x.id === id);
      if (!u) { d.close(); return; }
      const pct = u.total ? (u.loaded / u.total) * 100 : 0;
      const active = u.state === 'waiting' || u.state === 'uploading' || u.state === 'saving';
      cancel.hidden = !active;
      body.replaceChildren(
        h('div', { class: 'progress' }, h('div', { class: 'progress-fill', style: `width:${pct.toFixed(1)}%` })),
        dl([
          [t('scans.state'), this.uploadText(u)],
          [t('scans.sent'), `${fmtBytes(u.loaded)} / ${fmtBytes(u.total)} (${pct.toFixed(1)} %)`],
          [t('scans.speed'), u.speed ? `${fmtBytes(u.speed)}/s` : '–'],
          [t('scans.timeLeftLabel'), u.secondsLeft !== null && u.state === 'uploading' ? fmtDuration(u.secondsLeft) : '–'],
          [t('scans.elapsed'), fmtDuration((Date.now() - u.started) / 1000)],
          [t('scans.type'), t(`scans.kind.${u.kind}` as Key)],
          [t('scans.files'), u.files.map((f) => `${f.name} (${fmtBytes(f.size)})`).join(', ')],
        ]),
        u.error ? h('p', { class: 'error-text' }, u.error) : '',
        h('p', { class: 'warn-line' }, t('scans.uploadKeepOpen')));
    };
    cancel.addEventListener('click', async () => {
      if (!await ask(t('scans.cancelConfirm'), { ok: t('scans.cancelUpload'), danger: true })) return;
      uploadsFor(this.project.id).find((x) => x.id === id)?.cancel();
    });
    const timer = setInterval(draw, 1000); // elapsed time ticks even without progress events
    const d = modal({ title: uploadsFor(this.project.id).find((x) => x.id === id)?.name ?? '', body,
      actions: [cancel, h('button', { class: 'btn', onclick: () => d.close() }, t('common.close'))],
      onClose: () => { clearInterval(timer); this.detailListeners.delete(draw); } });
    this.detailListeners.add(draw);
    draw();
  }

  /** Details of a scan: status, conversion stage and log, size and extent. Live while open. */
  private openScanDetails(id: number) {
    const body = h('div', { class: 'details' });
    let closed = false;
    const draw = async () => {
      let s: Scan;
      try { s = await api.scan(id); } catch { if (!closed) d.close(); return; }
      if (closed) return;
      const progress = this.progress.get(id);
      const ext = s.min && s.max ? s.max.map((v, k) => (v - s.min![k]).toFixed(1)).join(' × ') + ' m' : '–';
      const log = (s.log ?? []).filter((l) => !/^(INFO|filesize|min:|max:)/.test(l)).slice(-12);
      body.replaceChildren(
        dl([
          [t('scans.state'), s.status === 'converting' && progress ? `${t('scans.status.converting')} · ${progress}` : t(`scans.status.${s.status}` as Key)],
          [t('scans.type'), t(`scans.kind.${s.kind}` as Key)],
          [t('scans.points'), s.pointCount ? fmtInt(s.pointCount) : '–'],
          [t('scans.uploadSize'), fmtBytes(s.sourceBytes)],
          [t('scans.extent'), ext],
          [t('scans.added'), new Date(s.addedAt).toLocaleString()],
          [t('scans.converted'), s.convertedAt ? new Date(s.convertedAt).toLocaleString() : '–'],
        ]),
        s.error ? h('p', { class: 'error-text' }, localizeServerMessage(s.error, getLang())) : '',
        log.length ? h('div', {}, h('div', { class: 'faint', style: 'font-size:12px;margin:10px 0 4px' }, t('scans.log')),
          h('pre', { class: 'log' }, log.join('\n'))) : '');
    };
    let pending = false;
    const redraw = () => { if (pending) return; pending = true; setTimeout(() => { pending = false; void draw(); }, 400); };
    const d = modal({ title: this.scans.find((x) => x.id === id)?.name ?? '', body, wide: true,
      actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.close'))],
      onClose: () => { closed = true; this.detailListeners.delete(redraw); } });
    this.detailListeners.add(redraw);
    void draw();
  }

  private openEdit(s: Scan) {
    const name = h('input', { class: 'input', value: s.name });
    const kind = this.kindSelect(s.kind);
    const err = h('div', { class: 'error-text' });
    const d = modal({
      title: s.name,
      body: h('div', {}, field(t('scans.name'), name), field(t('scans.type'), kind),
        s.error ? h('p', { class: 'error-text' }, localizeServerMessage(s.error, getLang())) : null, err),
      actions: [
        h('button', { class: 'btn danger', style: 'margin-right:auto', onclick: async () => {
          if (!await ask(t('scans.deleteConfirm').replace('{name}', s.name), { ok: t('common.delete'), danger: true })) return;
          try { await api.deleteScan(s.id); d.close(); this.removeScan(s.id); } catch (e) { err.textContent = (e as Error).message; }
        } }, t('common.delete')),
        h('button', { class: 'btn', onclick: () => d.close() }, t('common.cancel')),
        h('button', { class: 'btn primary', onclick: async () => {
          try { await api.updateScan(s.id, { name: name.value, kind: kind.value as ScanKind }); d.close(); this.refreshScan(s.id); } catch (e) { err.textContent = (e as Error).message; }
        } }, t('common.save')),
      ],
    });
  }

  private kindSelect(value: ScanKind = 'drone') {
    return h('select', { class: 'input' }, ...KINDS.map((k) => h('option', { value: k, selected: k === value }, t(`scans.kind.${k}` as Key))));
  }

  openUpload() {
    const files = h('input', { class: 'input', type: 'file', multiple: true, accept: '.las,.laz' });
    const name = h('input', { class: 'input', placeholder: t('scans.namePlaceholder') });
    const kind = this.kindSelect('drone');
    const info = h('div', { class: 'dim', style: 'font-size:12px;min-height:18px' });
    const err = h('div', { class: 'error-text' });
    // The photos are checked against the extent in the chosen scan files' headers (LAS and LAZ have it).
    const photos = photoPicker(async () => {
      const list = [...(files.files ?? [])];
      if (!list.length) return null;
      const all = await Promise.all(list.map(async (f) => lasExtent(await f.slice(0, LAS_HEADER_BYTES).arrayBuffer())));
      if (all.some((e) => !e)) return null;
      const ex = all as Extent[];
      return { min: [0, 1, 2].map((i) => Math.min(...ex.map((e) => e.min[i]))), max: [0, 1, 2].map((i) => Math.max(...ex.map((e) => e.max[i]))) };
    });
    const go = h('button', { class: 'btn primary' }, t('scans.add')) as HTMLButtonElement;
    // The same scan twice in the project: said plainly before anything is sent (the server refuses it as well).
    const dupe = h('div', { class: 'dupe-warning', hidden: true });
    const checkDupe = () => {
      const list = [...(files.files ?? [])];
      const d = findDuplicate(this.scans, name.value, list.map((f) => ({ name: f.name, size: f.size })));
      dupe.hidden = !d;
      dupe.textContent = !d ? '' : d.file
        ? t('scans.dupeFile').replace('{file}', d.file).replace('{scan}', d.scan)
        : t('scans.dupeName').replace('{scan}', d.scan);
      go.disabled = !!d;
      return d;
    };
    name.addEventListener('input', checkDupe);
    files.addEventListener('change', () => {
      const list = [...(files.files ?? [])];
      info.textContent = list.length ? `${list.length} ${t('scans.fileCount')}, ${fmtBytes(list.reduce((a, f) => a + f.size, 0))}` : '';
      if (list.length === 1 && !name.value) name.value = list[0].name.replace(/\.(las|laz)$/i, '');
      checkDupe();
    });
    const d = modal({
      title: t('scans.add'),
      body: h('div', {}, field(t('scans.files'), files), info, field(t('scans.name'), name), dupe, field(t('scans.type'), kind),
        field(t('photos.question'), photos.element), err),
      actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.cancel')), go],
    });
    go.addEventListener('click', async () => {
      const list = [...(files.files ?? [])];
      if (!list.length) { err.textContent = t('scans.chooseFiles'); return; }
      if (checkDupe()) return;
      const set = await photos.value();
      if (set === undefined) { err.textContent = t('photos.answer'); return; }
      if (set && 'error' in set) { err.textContent = set.error; return; }
      // The upload runs on in the background: it shows in this panel, a click there gives the details.
      startUpload(this.project.id, { name: name.value, kind: kind.value as ScanKind, files: list }, (scan) => {
        this.refreshScan(scan.id);
        toast(`${scan.name}: ${t('scans.status.queued')}`, 'ok');
        setTimeout(() => dismissUpload(uploadsFor(this.project.id).find((u) => u.scan?.id === scan.id)?.id ?? -1), 1500);
        // Then the photos, as an upload of their own.
        if (set) startPhotoUpload(this.project.id, scan, set, () => photosChanged(scan.name));
      });
      d.close();
      toast(t('scans.uploadStarted'));
    });
  }
}

/** Photos finished uploading: tell the photo view (it reloads the list) and the user. */
function photosChanged(scanName: string) {
  dispatchEvent(new Event('tp-photos-changed'));
  toast(`${scanName}: ${t('photos.uploaded')}`, 'ok');
}

/** A two-column list of label → value. */
function dl(rows: [string, string][]) {
  return h('dl', { class: 'kv' }, ...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
}

/** "stage · 40 %" (or "40 %" without a stage) for the scan list. */
function progressText(p: Progress): string {
  return `${p.stage ? `${t(`scans.stage.${p.stage}` as Key)} · ` : ''}${Math.round(p.percent)} %`;
}
