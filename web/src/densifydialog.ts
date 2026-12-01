// Denser display per scan (masters, start page → right-click a project): tick the scans to show densified. Viewers of
// the project then get the "Denser display" tick in the Display panel and can switch it on or off for themselves.
import { api, type Project } from './api';
import { fmtInt, h, modal, toast } from './dom';
import { t } from './i18n';

export async function openDensifyDialog(p: Project, onChange: () => void) {
  let scans;
  try { scans = (await api.scans(p.id)).filter((s) => s.status === 'ready'); } catch (e) { toast((e as Error).message, 'error'); return; }
  const chosen = new Set(p.denseScanIds);
  const boxes = scans.map((s) => {
    const c = h('input', { type: 'checkbox', checked: chosen.has(s.id) }) as HTMLInputElement;
    c.addEventListener('change', () => { if (c.checked) chosen.add(s.id); else chosen.delete(s.id); });
    return { s, c };
  });
  const setAll = (on: boolean) => { for (const b of boxes) { b.c.checked = on; if (on) chosen.add(b.s.id); else chosen.delete(b.s.id); } };
  const body = h('div', {},
    h('p', {}, t('densify.text')),
    h('div', { class: 'row-actions', style: 'margin-bottom:8px' },
      h('button', { class: 'btn sm', type: 'button', onclick: () => setAll(true) }, t('densify.all')),
      h('button', { class: 'btn sm', type: 'button', onclick: () => setAll(false) }, t('densify.none'))),
    scans.length ? h('div', { class: 'noise-scans' }, ...boxes.map(({ s, c }) => h('label', { class: 'check noise-scan' },
      c, h('span', { class: 'name' }, s.name), h('span', { class: 'faint' }, `${fmtInt(s.pointCount ?? 0)} ${t('noise.points')}`))))
      : h('p', { class: 'dim' }, t('densify.noScans')));
  const d = modal({
    title: `${t('densify.title')} · ${p.name}`, body,
    actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.cancel')),
      h('button', { class: 'btn primary', onclick: async () => {
        try {
          await api.setDenseScans(p.id, [...chosen]);
          d.close();
          toast(chosen.size ? t('densify.saved').replace('{n}', String(chosen.size)) : t('densify.off'), 'ok');
          onChange();
        } catch (e) { toast((e as Error).message, 'error'); }
      } }, t('common.save'))],
  });
}
