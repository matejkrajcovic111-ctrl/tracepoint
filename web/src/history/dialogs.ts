// Who drew what, and when: the History window of one object and the project's Recent changes (masters). A master
// restores an earlier version (also of a deleted object) as their own change, so their undo takes it back.
import { api, type Entity, type EntityHistory, type RecentChange, type User } from '../api';
import { fmtInt, h, modal, toast } from '../dom';
import { t, type Key } from '../i18n';
import { describeChange, fmtWhen, type Change } from './describe';

export interface HistoryContext {
  isMaster: boolean;
  layerName: (id: number) => string;
  /** A restored object goes into the drawing. */
  put: (e: Entity) => void;
  /** Select an object and bring it into view; false when it is not in the drawing. */
  show: (id: number) => boolean;
}

const what = (c: Pick<Change, 'kind' | 'before' | 'after'>) => describeChange(c).map((k) => t(k as Key)).join(', ');
/** The state a change's "restore" brings back: after it, or for a delete the state just before. */
const restorable = (c: Change) => (c.kind === 'delete' ? c.before : c.after);

async function restore(id: number, c: Change, version: number, ctx: HistoryContext) {
  const e = await api.restoreEntity(id, { opId: c.opId, version, state: c.kind === 'delete' ? 'before' : 'after' });
  ctx.put(e);
  toast(t('history.restoredOk'), 'ok');
  return e;
}

const objectName = (type: string, number?: number | null, code?: string | null) =>
  [t(`cad.tool.${type}` as Key), number != null ? String(number) : '', code ? `(${code})` : ''].filter(Boolean).join(' ');

/** The History window of one object: every change, oldest first; masters restore a version. */
export async function openHistory(id: number, ctx: HistoryContext) {
  let data: EntityHistory;
  try { data = await api.history(id); } catch (err) { toast((err as Error).message, 'error'); return; }
  const body = h('div', { class: 'history' });
  const dlg = modal({ title: `${t('history.title')}: ${objectName(data.entity.type, data.entity.props.number, data.entity.props.code)}`, body, wide: true, autofocus: false });
  const render = () => {
    const last = data.changes.length - 1;
    body.replaceChildren(
      data.deleted ? h('p', { class: 'hint' }, t('history.isDeleted')) : '',
      h('div', { class: 'table-wrap' }, h('table', { class: 'grid history-table' },
        h('thead', {}, h('tr', {}, ...['history.when', 'history.who', 'history.what', 'props.layer'].map((k) => h('th', {}, t(k as Key))), h('th', {}, ''))),
        h('tbody', {}, ...data.changes.map((c, i) => {
          const target = restorable(c);
          // The newest state of a live object is what it is now: nothing to restore there.
          const can = ctx.isMaster && target && !target.deleted && !(i === last && !data.deleted && c.kind !== 'delete');
          return h('tr', {},
            h('td', { class: 'mono' }, fmtWhen(c.at)),
            h('td', {}, c.userName ?? '–'),
            h('td', {}, what(c)),
            h('td', {}, target ? ctx.layerName(target.layerId) : '–'),
            h('td', {}, can ? h('button', { class: 'btn sm master', type: 'button', onclick: async () => {
              try {
                await restore(id, c, data.version, ctx);
                data = await api.history(id);
                render();
              } catch (err) { toast((err as Error).message, 'error'); }
            } }, t(c.kind === 'delete' ? 'history.undelete' : 'history.restore')) : ''));
        })))));
  };
  render();
  return dlg;
}

/** The project's recent changes (masters), newest first, by person; a click shows the object. */
export function openRecentChanges(projectId: number, users: User[], ctx: HistoryContext) {
  const who = h('select', { class: 'input', style: 'width:auto' },
    h('option', { value: '' }, t('history.everyone')),
    ...users.map((u) => h('option', { value: String(u.id) }, u.displayName))) as HTMLSelectElement;
  const list = h('div', { class: 'table-wrap' });
  const body = h('div', { class: 'history' }, h('div', { class: 'history-filter' }, h('span', {}, t('history.who')), who), list);
  const dlg = modal({ title: t('history.recent'), body, wide: true, autofocus: false });
  const load = async () => {
    list.replaceChildren(h('p', { class: 'faint' }, t('common.loading')));
    let rows: RecentChange[];
    try { rows = await api.changes(projectId, who.value ? Number(who.value) : null); } catch (err) { list.replaceChildren(h('p', { class: 'error-text' }, (err as Error).message)); return; }
    if (!rows.length) { list.replaceChildren(h('p', { class: 'faint' }, t('history.none'))); return; }
    list.replaceChildren(h('table', { class: 'grid history-table' },
      h('thead', {}, h('tr', {}, ...['history.when', 'history.who', 'history.what', 'history.object'].map((k) => h('th', {}, t(k as Key))), h('th', {}, ''))),
      h('tbody', {}, ...rows.map((c) => h('tr', {},
        h('td', { class: 'mono' }, fmtWhen(c.at)),
        h('td', {}, c.userName ?? '–'),
        h('td', {}, what(c)),
        h('td', {}, objectName(c.type, c.number, c.code)),
        h('td', { class: 'history-actions' },
          !c.deletedNow ? h('button', { class: 'btn sm', type: 'button', onclick: () => { if (ctx.show(c.entityId)) dlg.close(); else toast(t('history.notHere')); } }, t('history.show')) : '',
          h('button', { class: 'btn sm ghost', type: 'button', onclick: () => { void openHistory(c.entityId, ctx); } }, t('history.open'))))))));
    if (rows.length >= 200) list.append(h('p', { class: 'hint' }, `${t('history.limit')} (${fmtInt(200)})`));
  };
  who.addEventListener('change', () => { void load(); });
  void load();
  return dlg;
}
