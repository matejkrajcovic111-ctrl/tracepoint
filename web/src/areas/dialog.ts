// The dialog after a master draws a work area: name, worker and colour (the next free palette colour).
import { api, type Area, type User } from '../api';
import { field, h, modal, toast } from '../dom';
import { t } from '../i18n';
import { AREA_COLORS, nextColor } from './geom';

export async function openAreaDialog(projectId: number, corners: [number, number][], areas: Area[], onMade: (a: Area) => void) {
  let users: User[];
  try { users = await api.users(); } catch (e) { toast((e as Error).message, 'error'); return; }
  const workers = users.filter((u) => u.role === 'worker' && u.active !== false);
  const name = h('input', { class: 'input', value: `${t('area.inArea')} ${areas.length + 1}` }) as HTMLInputElement;
  const worker = h('select', { class: 'input' },
    h('option', { value: '' }, t('area.noWorker')),
    ...workers.map((u) => h('option', { value: String(u.id) }, u.displayName))) as HTMLSelectElement;
  if (workers.length) worker.value = String(workers.find((w) => !areas.some((a) => a.workerId === w.id))?.id ?? workers[0].id);
  const color = h('input', { class: 'input area-color-input', type: 'color', value: nextColor(areas.map((a) => a.color)) }) as HTMLInputElement;
  const swatches = h('div', { class: 'area-swatches' }, ...AREA_COLORS.map((c) =>
    h('button', { class: 'area-swatch', type: 'button', title: c, style: `background:${c}`, onclick: () => { color.value = c; } })));
  const err = h('div', { class: 'error-text' });
  const go = h('button', { class: 'btn primary' }, t('common.create')) as HTMLButtonElement;
  const d = modal({
    title: t('area.new'),
    body: h('div', {}, field(t('area.name'), name), field(t('area.worker'), worker),
      field(t('area.color'), h('div', { class: 'area-color-row' }, color, swatches)),
      h('p', { class: 'faint', style: 'font-size:12px;margin:8px 0 0' }, `${corners.length} ${t('area.corners')}`), err),
    actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.cancel')), go],
  });
  go.addEventListener('click', async () => {
    go.disabled = true;
    try {
      const a = await api.createArea(projectId, { name: name.value.trim(), polygon: corners, color: color.value, workerId: worker.value ? Number(worker.value) : null });
      d.close();
      toast(t('area.created'), 'ok');
      onMade(a);
    } catch (e) { err.textContent = (e as Error).message; go.disabled = false; }
  });
}
