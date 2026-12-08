// Contours (VRS, masters): a window to choose the scans (all or some; classified ones are ticked), the spacing and
// how often an index line comes. The server draws them over the ground (class 2) of the whole of the chosen scans,
// straight into the drawing on VRSTEVNICE / VRSTEVNICE_HLAVNE, replacing earlier contours (one Ctrl+Z brings those
// back). The same window shows / hides or deletes all contours together; the DXF export takes them by their layers.
import { api, type Scan } from './api';
import type { CadModel } from './cad/model';
import { contourLayerChoice } from './cad/contourlayers';
import { ask, h, modal, toast } from './dom';
import { t } from './i18n';
import { getPref, setPref } from './prefs';

interface Opts { model: CadModel; projectId: number; say: (s: string) => void }

const PRESETS = [0.25, 0.5, 1, 2, 5];
const isContour = (e: { props?: Record<string, unknown> | null }) => typeof e.props?.contour === 'number';

/** The ids of the two contour layers that exist (project layers named like them). */
function contourLayerIds(model: CadModel): number[] {
  const c = contourLayerChoice(model.layers);
  return [c.basic, c.index].flatMap((x) => ('use' in x ? [x.use] : []));
}

export async function openContours(o: Opts) {
  let scans: Scan[];
  try { scans = (await api.scans(o.projectId)).filter((s) => s.status === 'ready' && s.min); } catch (e) { toast((e as Error).message, 'error'); return; }
  const saved = getPref<{ interval?: number; every?: number }>('contours') ?? {};

  // The scans: classified ones ticked.
  const boxes = scans.map((s) => {
    const input = h('input', { type: 'checkbox', checked: !!s.classifiedAt }) as HTMLInputElement;
    input.checked = !!s.classifiedAt;
    return { s, input, el: h('label', { class: 'check ct-scan' }, input, h('span', {}, s.name),
      h('span', { class: `ct-tag${s.classifiedAt ? ' ok' : ''}` }, t(s.classifiedAt ? 'contour.classified' : 'contour.notClassified'))) };
  });
  const all = h('input', { type: 'checkbox' }) as HTMLInputElement;
  const syncAll = () => { all.checked = boxes.length > 0 && boxes.every((b) => b.input.checked); };
  all.addEventListener('change', () => { for (const b of boxes) b.input.checked = all.checked; });
  for (const b of boxes) b.input.addEventListener('change', syncAll);
  syncAll();

  const interval = h('input', { class: 'input mono ct-num', inputmode: 'decimal', value: String(saved.interval ?? 1) }) as HTMLInputElement;
  interval.value = String(saved.interval ?? 1);
  const presets = h('span', { class: 'ct-presets' }, ...PRESETS.map((v) =>
    h('button', { class: 'btn small', type: 'button', onclick: () => { interval.value = String(v); } }, `${v} m`)));
  const every = h('input', { class: 'input mono ct-num', inputmode: 'numeric', value: String(saved.every ?? 5) }) as HTMLInputElement;
  every.value = String(saved.every ?? 5);

  // What is in the drawing now: show / hide or delete all contours together.
  const existing = h('div', { class: 'ct-existing' });
  const renderExisting = () => {
    const ids = [...o.model.entities.values()].filter(isContour).map((e) => e.id);
    const layerIds = contourLayerIds(o.model);
    const shown = layerIds.some((id) => o.model.isVisible(id));
    if (!ids.length) { existing.replaceChildren(h('span', { class: 'ie-dim' }, t('contour.noneYet'))); return; }
    existing.replaceChildren(
      h('span', {}, t('contour.existing').replace('{n}', String(ids.length))),
      h('button', { class: 'btn small', type: 'button', onclick: () => {
        // Both layers go the same way: hidden when either shows, else both shown.
        for (const id of layerIds) if (o.model.isVisible(id) === shown) o.model.toggleOn(id);
        renderExisting();
      } }, t(shown ? 'contour.hide' : 'contour.show')),
      h('button', { class: 'btn small danger', type: 'button', onclick: async () => {
        if (!(await ask(t('contour.deleteAsk').replace('{n}', String(ids.length)), { ok: t('contour.deleteAll'), danger: true }))) return;
        try {
          await o.model.apply({ create: [], update: [], delete: ids });
          o.say(t('contour.deleted').replace('{n}', String(ids.length)));
        } catch (e) { toast((e as Error).message, 'error'); }
        renderExisting();
      } }, t('contour.deleteAll')));
  };
  renderExisting();

  const go = h('button', { class: 'btn primary', type: 'button' }, t('contour.create')) as HTMLButtonElement;
  const body = h('div', { class: 'ct' },
    h('div', { class: 'field' }, h('span', {}, t('contour.scans')),
      boxes.length ? h('div', { class: 'ct-scans' }, h('label', { class: 'check ct-all' }, all, t('contour.allScans')), ...boxes.map((b) => b.el))
        : h('span', { class: 'ie-dim' }, t('contour.noScans'))),
    h('div', { class: 'field' }, h('span', {}, t('contour.interval')), h('div', { class: 'ie-inline' }, interval, 'm', presets)),
    h('div', { class: 'field' }, h('span', {}, t('contour.every')), h('div', { class: 'ie-inline' }, every, h('span', { class: 'ie-dim' }, t('contour.everyHint')))),
    h('p', { class: 'note' }, t('contour.note')),
    h('div', { class: 'field' }, h('span', {}, t('contour.inDrawing')), existing));
  const win = modal({ title: t('modify.contour'), body, wide: true,
    actions: [h('button', { class: 'btn', type: 'button', onclick: () => win.close() }, t('comment.cancel')), go] });

  go.addEventListener('click', async () => {
    const scanIds = boxes.filter((b) => b.input.checked).map((b) => b.s.id);
    const iv = Number(interval.value.replace(',', '.')), ev = Number(every.value);
    if (!scanIds.length) { toast(t('contour.pickScan'), 'error'); return; }
    if (!(iv >= 0.01 && iv <= 100)) { toast(t('contour.badInterval'), 'error'); interval.focus(); return; }
    if (!(Number.isInteger(ev) && ev >= 1 && ev <= 100)) { toast(t('contour.badEvery'), 'error'); every.focus(); return; }
    setPref('contours', { interval: iv, every: ev });
    go.disabled = true;
    go.textContent = t('contour.busy');
    o.say(t('contour.busy'));
    try {
      // The two layers exist first (made with the usual look the first time).
      const choice = contourLayerChoice(o.model.layers);
      const layerId = async (c: typeof choice.basic) => {
        if ('use' in c) return c.use;
        const made = await api.createLayer(o.projectId, { ...c.create });
        o.model.upsertLayer(made);
        return made.id;
      };
      const layers = { basic: await layerId(choice.basic), index: await layerId(choice.index) };
      const r = await api.contours(o.projectId, { scanIds, interval: iv, every: ev, layers });
      if (r.noGround) { o.say(t('contour.noGround')); toast(t('contour.noGround'), 'error', 9000); return; }
      if (!r.created) { o.say(t('contour.none')); toast(t('contour.none'), 'info'); return; }
      await o.model.reloadEntities();
      // New contours on hidden layers would look like nothing happened.
      for (const id of [layers.basic, layers.index]) if (!o.model.isVisible(id)) o.model.toggleOn(id);
      const msg = t('contour.done').replace('{n}', String(r.created)) + (r.removed ? ` ${t('contour.replaced').replace('{n}', String(r.removed))}` : '');
      o.say(msg);
      toast(msg, 'ok');
      win.close();
    } catch (e) {
      o.say((e as Error).message);
      toast((e as Error).message, 'error');
    } finally {
      go.disabled = false;
      go.textContent = t('contour.create');
    }
  });
}
