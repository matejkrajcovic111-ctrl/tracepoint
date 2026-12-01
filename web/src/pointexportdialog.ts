// Exporting the point cloud as LAS or LAZ (File → Export point cloud…, or right-click a project on the start page):
// whole scans (one or merged, masters), the open work area, or the inside of the clipping box (masters); all classes
// or chosen ones. Full resolution, national-grid coordinates. The file is made on the server, then downloaded.
import { api, type PointExportJob, type Scan } from './api';
import { fmtInt, h, modal, toast } from './dom';
import { t, type Key } from './i18n';
import { CLASSES } from './viewer/classes';

export interface PointExportOptions {
  projectId: number;
  projectName: string;
  isMaster: boolean;
  /** The work area open in the workspace. */
  area?: { id: number; name: string } | null;
  /** The clipping box, when one is set (real coordinates). */
  box?: { center: number[]; size: number[]; yaw: number } | null;
}

type Source = 'scans' | 'area' | 'box';

const sizeText = (b: number | null) => (b == null ? '' : b > 2 ** 30 ? `${(b / 2 ** 30).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 2 ** 20))} MB`);

export function jobText(j: PointExportJob): string {
  if (j.state === 'waiting') return t('pexport.waiting');
  if (j.state === 'running') return `${t('pexport.running')} ${j.percent} %`;
  if (j.state === 'failed') return `${t('pexport.failed')}: ${j.error ?? ''}`;
  return `${fmtInt(j.points ?? 0)} ${t('noise.points')} · ${sizeText(j.size)}`;
}

export function openPointExportDialog(o: PointExportOptions) {
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let source: Source = o.area ? 'area' : o.box && o.isMaster ? 'box' : 'scans';
  let format: 'las' | 'laz' = 'laz';
  let allClasses = true;
  const classes = new Set<number>(CLASSES.map((c) => c.code));
  const chosen = new Set<number>();
  let scans: Scan[] = [];
  const form = h('div', { class: 'noise-dialog' });
  const jobsBox = h('div', { class: 'noise-scans' });
  const err = h('div', { class: 'error-text' });
  const go = h('button', { class: 'btn primary' }, t('pexport.start')) as HTMLButtonElement;

  const radio = <T extends string>(name: string, v: T, cur: T, label: string, set: (v: T) => void, enabled = true) => {
    const r = h('input', { type: 'radio', name, checked: cur === v, disabled: !enabled }) as HTMLInputElement;
    r.addEventListener('change', () => { set(v); drawForm(); });
    return h('label', { class: 'check noise-level' }, r, h('span', {}, label));
  };
  const box = (checked: boolean, enabled: boolean, onChange: (on: boolean) => void) => {
    const c = h('input', { type: 'checkbox', checked, disabled: !enabled }) as HTMLInputElement;
    c.addEventListener('change', () => { onChange(c.checked); updateGo(); });
    return c;
  };
  const updateGo = () => {
    go.disabled = (source === 'scans' && !chosen.size) || (!allClasses && !classes.size);
  };

  const drawForm = () => {
    const sources: HTMLElement[] = [];
    if (o.isMaster) sources.push(radio('pexport-source', 'scans', source, t('pexport.scans'), (v) => (source = v)));
    if (o.area) sources.push(radio('pexport-source', 'area', source, `${t('pexport.area')}: ${o.area.name}`, (v) => (source = v)));
    if (o.isMaster) sources.push(radio('pexport-source', 'box', source, o.box ? t('pexport.box') : `${t('pexport.box')} (${t('clip.needBox')})`, (v) => (source = v), !!o.box));
    form.replaceChildren(
      h('p', {}, t('pexport.text')),
      h('div', { class: 'field' }, h('span', {}, t('pexport.what')), h('div', { class: 'noise-levels' }, ...sources)),
      source === 'scans'
        ? h('div', { class: 'noise-scans' }, ...scans.map((s) => h('label', { class: 'check noise-scan' },
          box(chosen.has(s.id), s.status === 'ready', (on) => { if (on) chosen.add(s.id); else chosen.delete(s.id); }),
          h('span', { class: 'name' }, s.name),
          h('span', { class: 'faint' }, s.status === 'ready' ? `${fmtInt(s.pointCount ?? 0)} ${t('noise.points')}` : t('noise.notReady')))))
        : '',
      h('div', { class: 'field' }, h('span', {}, t('pexport.format')), h('div', { class: 'noise-levels' },
        radio('pexport-format', 'laz', format, t('pexport.laz'), (v) => (format = v)),
        radio('pexport-format', 'las', format, t('pexport.las'), (v) => (format = v)))),
      h('div', { class: 'field' }, h('span', {}, t('pexport.classes')), h('div', { class: 'noise-levels' },
        radio('pexport-classes', 'all', allClasses ? 'all' : 'some', t('pexport.allClasses'), () => (allClasses = true)),
        radio('pexport-classes', 'some', allClasses ? 'all' : 'some', t('pexport.someClasses'), () => (allClasses = false)))),
      allClasses ? '' : h('div', { class: 'class-legend' }, ...CLASSES.map((c) => h('label', { class: 'check class-row' },
        box(classes.has(c.code), true, (on) => { if (on) classes.add(c.code); else classes.delete(c.code); }),
        h('span', { class: 'class-swatch', style: `background:${c.color}` }), h('span', {}, t(`class.${c.key}` as Key))))),
      err);
    updateGo();
  };

  const drawJobs = async () => {
    let jobs: PointExportJob[];
    try { jobs = await api.pointExports(o.projectId); } catch { return; }
    if (closed) return;
    jobsBox.replaceChildren(...jobs.slice().reverse().map((j) => h('div', { class: 'noise-scan' },
      h('span', { class: 'name' }, j.name),
      h('span', { class: j.state === 'failed' ? 'noise-due' : 'dim' }, jobText(j)),
      j.state === 'ready' ? h('a', { class: 'btn primary', href: `/api/points-exports/${j.id}/file`, download: j.name }, t('pexport.download')) : '')));
    jobsBox.style.display = jobs.length ? '' : 'none';
    if (timer) clearTimeout(timer);
    if (jobs.some((j) => j.state === 'waiting' || j.state === 'running')) timer = setTimeout(() => void drawJobs(), 1500);
  };

  go.addEventListener('click', async () => {
    err.textContent = '';
    go.disabled = true;
    try {
      await api.startPointExport(o.projectId, {
        format, source,
        ...(source === 'scans' ? { scanIds: [...chosen] } : {}),
        ...(source === 'area' && o.area ? { areaId: o.area.id } : {}),
        ...(source === 'box' && o.box ? { box: o.box } : {}),
        ...(allClasses ? {} : { classes: [...classes] }),
      });
      toast(t('pexport.started'), 'ok');
      await drawJobs();
    } catch (e) { err.textContent = (e as Error).message; }
    updateGo();
  });

  const d = modal({
    title: `${t('pexport.title')} · ${o.projectName}`, body: h('div', {}, form, h('h3', { style: 'margin:12px 0 4px;font-size:13px' }, t('pexport.files')), jobsBox), wide: true,
    actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.close')), go],
    onClose: () => { closed = true; if (timer) clearTimeout(timer); },
  });
  drawForm();
  void drawJobs();
  if (o.isMaster) {
    api.scans(o.projectId).then((s) => {
      scans = s;
      if (scans.filter((x) => x.status === 'ready').length === 1) chosen.add(scans.find((x) => x.status === 'ready')!.id);
      if (!closed) drawForm();
    }).catch(() => {});
  }
}
