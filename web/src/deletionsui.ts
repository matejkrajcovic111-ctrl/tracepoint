// Instant cleaning in the 3D view: the project's pending deletions are hidden at once for everyone (pointview
// setDeletions). Masters get a bar at the bottom of the view while some are pending: how many, Undo (the last one),
// Apply cleaning (rebuild each affected scan once; the previous version goes to the bin) and the automatic Apply
// (a tick and a time of day, server time; a run missed while the server was off happens when it is back).
import { api, type AutoApply, type PendingDeletion, type Project, type Scan } from './api';
import { h, modal, toast } from './dom';
import { t } from './i18n';
import type { Deletion } from './viewer/deletions';
import type { PointView } from './viewer/pointview';

export type CleanBody = Parameters<typeof api.cleanScans>[1];

export function deletionsController(view: PointView, project: Project, isMaster: boolean, scans: () => Map<number, Scan>) {
  let list: PendingDeletion[] = [];
  const listeners: (() => void)[] = [];

  const count = h('strong', {});
  const undoBtn = h('button', { class: 'btn small', type: 'button', onclick: () => void undoLast() }, t('pending.undo')) as HTMLButtonElement;
  const applyBtn = h('button', { class: 'btn small primary master', type: 'button', onclick: () => apply() }, t('pending.apply')) as HTMLButtonElement;
  const autoTick = h('input', { type: 'checkbox' }) as HTMLInputElement;
  const autoTime = h('input', { type: 'time', class: 'pending-time', value: '02:00' }) as HTMLInputElement;
  const auto = h('label', { class: 'pending-auto', title: t('pending.autoHint') }, autoTick, t('pending.auto'), autoTime);
  const bar = h('div', { class: 'pending-bar', hidden: true }, count, undoBtn, applyBtn, auto);
  view.element.append(bar);

  async function saveAuto() {
    try {
      const s = await api.setAutoApply({ on: autoTick.checked, time: autoTime.value || '02:00' });
      toast(s.on ? t('pending.autoOn').replace('{}', s.time) : t('pending.autoOff'), 'ok');
    } catch (e) { toast((e as Error).message, 'error'); }
  }
  autoTick.addEventListener('change', () => void saveAuto());
  autoTime.addEventListener('change', () => { if (autoTick.checked) void saveAuto(); });
  if (isMaster) {
    api.getAutoApply().then((s: AutoApply) => { autoTick.checked = s.on; autoTime.value = s.time; }).catch(() => {});
  }

  function render() {
    count.textContent = t('pending.count').replace('{}', String(list.length));
    bar.hidden = !isMaster || !list.length;
    for (const fn of listeners) fn();
  }

  /** Hand the deletions to the viewer, per scan. */
  function push() {
    const byScan = new Map<number, Deletion[]>();
    for (const d of list) for (const s of d.scanIds) byScan.set(s, [...(byScan.get(s) ?? []), d]);
    view.setDeletions(byScan);
  }

  async function refresh() {
    try {
      list = (await api.listDeletions(project.id)).deletions;
    } catch { return; }
    push();
    render();
  }

  /** Delete (polygons or box): stored at once, hidden at once; no rebuild until Apply. */
  async function add(body: CleanBody): Promise<boolean> {
    try {
      const { deletion } = await api.cleanScans(project.id, body);
      list = [...list.filter((d) => d.id !== deletion.id), deletion];
      push();
      render();
      return true;
    } catch (e) {
      toast((e as Error).message, 'error');
      return false;
    }
  }

  async function undoLast() {
    const last = list[list.length - 1];
    if (!last) return;
    try {
      await api.undoDeletion(project.id, last.id);
    } catch (e) { toast((e as Error).message, 'error'); }
    await refresh();
  }

  function apply() {
    if (!list.length) return;
    const all = scans();
    const ids = [...new Set(list.flatMap((d) => d.scanIds))];
    const go = h('button', { class: 'btn primary master', type: 'button' }, t('pending.apply')) as HTMLButtonElement;
    const err = h('div', { class: 'error-text' });
    const d = modal({
      title: t('pending.apply'),
      body: h('div', {},
        h('p', {}, t('pending.applyText').replace('{}', String(list.length))),
        h('ul', { class: 'clip-list' }, ...ids.map((id) => h('li', {}, all.get(id)?.name ?? `#${id}`))),
        h('p', { class: 'warn-line' }, t('clip.cleanNote')), err),
      actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, t('common.cancel')), go],
    });
    go.addEventListener('click', async () => {
      go.disabled = true;
      try {
        await api.applyDeletions(project.id);
        d.close();
        toast(t('clip.started'), 'ok');
      } catch (e) {
        err.textContent = (e as Error).message;
        go.disabled = false;
      }
    });
  }

  void refresh();
  return {
    refresh,
    add,
    apply,
    undoLast,
    get count() { return list.length; },
    onChange(fn: () => void) { listeners.push(fn); },
  };
}
