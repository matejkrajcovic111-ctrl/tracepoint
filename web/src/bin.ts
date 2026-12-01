// The bin (masters): deleted projects, scans and the octrees a cleaning replaced; restore or delete for good.
import { RotateCcw, Trash2 } from 'lucide';
import { api, ApiError, type TrashItem } from './api';
import { ask, fmtBytes, h, icon, modal, toast } from './dom';
import { t, type Key } from './i18n';

const KIND: Record<TrashItem['kind'], Key> = {
  project: 'bin.kind.project', scan: 'bin.kind.scan', 'scan-before-clean': 'bin.kind.beforeClean',
};

const daysLeft = (iso: string) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000));

export function openBin(onChange: () => void) {
  const rows = h('tbody');
  const total = h('span', { class: 'faint' });
  const days = h('input', { class: 'input', type: 'number', min: '1', max: '365', step: '1', style: 'width:72px' }) as HTMLInputElement;
  const empty = h('button', { class: 'btn danger', type: 'button' }, icon(Trash2), t('bin.empty')) as HTMLButtonElement;

  const restore = async (item: TrashItem, withProject = false): Promise<void> => {
    try {
      await api.restoreTrash(item.id, withProject);
      toast(`${item.label}: ${t('bin.restored')}`, 'ok');
      onChange();
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'project-in-bin') {
        if (await ask(t('bin.withProject'), { ok: t('bin.restore') })) return restore(item, true);
        return;
      }
      toast((e as Error).message, 'error');
    }
  };

  const purge = async (item: TrashItem) => {
    if (!await ask(`${t('bin.purgeConfirm')}\n${item.label}`, { ok: t('common.delete'), danger: true })) return;
    try { await api.deleteTrash(item.id); await load(); } catch (e) { toast((e as Error).message, 'error'); }
  };

  const row = (i: TrashItem) => h('tr', {},
    h('td', {}, h('span', { class: 'badge' }, t(KIND[i.kind]))),
    h('td', {}, h('div', {}, i.label), i.kind !== 'project' && i.projectName ? h('div', { class: 'faint' }, i.projectName) : null),
    h('td', { class: 'dim' }, h('div', {}, i.deletedBy ?? '–'), h('div', { class: 'faint' }, new Date(i.deletedAt).toLocaleString())),
    h('td', { class: 'num' }, fmtBytes(i.bytes)),
    h('td', { class: 'dim' }, `${daysLeft(i.expiresAt)} ${t('bin.daysShort')}`),
    h('td', { class: 'row-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => restore(i) }, icon(RotateCcw), t('bin.restore')),
      h('button', { class: 'icon-btn', type: 'button', title: t('bin.purge'), onclick: () => purge(i) }, icon(Trash2))));

  async function load() {
    try {
      const bin = await api.trash();
      rows.replaceChildren(...(bin.items.length ? bin.items.map(row)
        : [h('tr', {}, h('td', { colspan: '6', class: 'faint empty-cell' }, t('bin.nothing')))]));
      total.textContent = `${t('bin.total')}: ${fmtBytes(bin.totalBytes)}`;
      if (!days.value || document.activeElement !== days) days.value = String(bin.days);
      empty.disabled = !bin.items.length;
    } catch (e) { toast((e as Error).message, 'error'); }
  }

  days.addEventListener('change', async () => {
    const n = Number(days.value);
    try { await api.setTrashDays(n); toast(t('bin.daysSaved'), 'ok'); } catch (e) { toast((e as Error).message, 'error'); }
    await load();
  });
  empty.addEventListener('click', async () => {
    if (!await ask(t('bin.emptyConfirm'), { ok: t('bin.empty'), danger: true })) return;
    try { await api.emptyTrash(); await load(); } catch (e) { toast((e as Error).message, 'error'); }
  });

  modal({
    title: t('bin.title'),
    wide: true,
    autofocus: false,
    body: h('div', { class: 'bin' },
      h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, ...(['bin.col.type', 'bin.col.name', 'bin.col.deleted', 'bin.col.size', 'bin.col.left'] as Key[])
          .map((k) => h('th', {}, t(k))), h('th', {}))),
        rows))),
    actions: [
      h('label', { class: 'bin-days' }, h('span', {}, t('bin.keep')), days, h('span', {}, t('bin.days'))),
      total, h('div', { class: 'spacer' }), empty,
    ],
  });
  void load();
}
