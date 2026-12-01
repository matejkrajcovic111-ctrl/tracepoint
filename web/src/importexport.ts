// Import (DXF, TXT) and export (DXF 3D/2D with point labels, TXT) dialogs, step 3. The server reads the file twice:
// a preview (what is in it, what is skipped, where it lies) and then the import with the chosen options.
import { api, type ImportPreview, type Layer } from './api';
import type { CadModel } from './cad/model';
import { field, fmtInt, h, modal, toast } from './dom';
import { t, type Key } from './i18n';
import { getPref, setPref } from './prefs';

interface Ctx {
  projectId: number;
  model: CadModel;
  userId: number;
  /** Ids of the selected objects. */
  selectedIds: () => number[];
  /** The cloud's height at the middle of the 3D view (null: no cloud there). */
  centerHeight: () => number | null;
  /** Show this extent in the 3D view. */
  fit: (min: [number, number, number], max: [number, number, number]) => void;
}

const TYPES = ['point', 'line', 'polyline', 'circle'] as const;
/** Layers one may put objects on: the project's and one's own personal ones. */
const targets = (ctx: Ctx): Layer[] => ctx.model.layers.filter((l) => l.ownerId == null || l.ownerId === ctx.userId);
const layerSelect = (ctx: Ctx) => h('select', { class: 'input' },
  ...targets(ctx).map((l) => h('option', { value: String(l.id), selected: l.id === ctx.model.currentLayerId() }, l.name))) as HTMLSelectElement;
const radio = (name: string, value: string, label: string, checked: boolean) =>
  h('label', { class: 'ie-choice' }, h('input', { type: 'radio', name, value, checked }), h('span', {}, label));
const checkbox = (label: string, checked: boolean) => {
  const input = h('input', { type: 'checkbox', checked }) as HTMLInputElement;
  return { input, el: h('label', { class: 'ie-choice' }, input, h('span', {}, label)) };
};
const picked = (root: HTMLElement, name: string) => (root.querySelector(`input[name="${name}"]:checked`) as HTMLInputElement | null)?.value;
const countsText = (c: Record<string, number>) => TYPES.filter((k) => c[k]).map((k) => `${t(`cad.tool.${k}` as Key)}: ${fmtInt(c[k])}`).join(' · ');

// ---- import -------------------------------------------------------------------------------------
export function openImport(ctx: Ctx) {
  const file = h('input', { type: 'file', accept: '.dxf,.txt,.csv', class: 'input ie-file' }) as HTMLInputElement;
  const details = h('div', { class: 'ie-details' });
  const go = h('button', { class: 'btn primary', type: 'button', disabled: true }, t('ie.import')) as HTMLButtonElement;
  const cancel = h('button', { class: 'btn', type: 'button' }, t('common.cancel'));
  const dlg = modal({ title: t('ie.importTitle'), body: h('div', { class: 'ie' }, field(t('ie.file'), file), details), actions: [cancel, go], wide: true });
  cancel.addEventListener('click', () => dlg.close());

  let order = getPref<string>('import-order') === 'nxyzc' ? 'nxyzc' : 'nyxzc';
  let options: () => Record<string, string> = () => ({});
  let duplicates = 0;

  const preview = async () => {
    const f = file.files?.[0];
    go.disabled = true;
    if (!f) return;
    details.replaceChildren(h('p', { class: 'ie-note' }, t('ie.reading')));
    const form = new FormData();
    form.append('order', order);
    form.append('file', f);
    let pv: ImportPreview;
    try { pv = await api.importPreview(ctx.projectId, form); } catch (e) { details.replaceChildren(h('p', { class: 'ie-warn' }, (e as Error).message)); return; }
    render(pv);
  };

  const render = (pv: ImportPreview) => {
    const parts: (HTMLElement | string)[] = [];
    parts.push(h('p', { class: 'ie-summary' }, pv.count ? `${t('ie.found')}: ${countsText(pv.counts)}` : t('ie.nothing')));
    if (pv.count > pv.max) parts.push(h('p', { class: 'ie-warn' }, `${t('ie.tooMany')} ${fmtInt(pv.max)}.`));
    if (pv.farKm != null) parts.push(h('p', { class: 'ie-warn' }, t('ie.far').replace('{}', String(pv.farKm))));
    if (pv.skipped && Object.keys(pv.skipped).length) {
      parts.push(h('p', { class: 'ie-note' }, `${t('ie.skipped')}: ${Object.entries(pv.skipped).map(([k, n]) => `${k} ${fmtInt(n)}`).join(', ')}`));
    }

    // Layers: DXF keeps its own or goes on one; TXT points go on one layer.
    const one = layerSelect(ctx);
    let layerMode = () => 'one';
    if (pv.kind === 'dxf' && pv.layers?.length) {
      const keep = radio('ie-layers', 'keep', t('ie.keepLayers'), true);
      const onto = radio('ie-layers', 'one', t('ie.oneLayer'), false);
      const table = h('table', { class: 'ie-table' },
        h('thead', {}, h('tr', {}, h('th', {}, t('props.layer')), h('th', {}, t('ie.objects')), h('th', {}, ''))),
        h('tbody', {}, ...pv.layers.map((l) => h('tr', {}, h('td', {}, l.name), h('td', { class: 'mono' }, fmtInt(l.count)),
          h('td', { class: l.exists ? 'ie-dim' : 'ie-new' }, l.exists ? t('ie.layerExists') : t('ie.layerNew'))))));
      parts.push(h('div', { class: 'ie-group' }, keep, table, h('div', { class: 'ie-inline' }, onto, one)));
      const root = parts[parts.length - 1] as HTMLElement;
      layerMode = () => picked(root, 'ie-layers') ?? 'keep';
      one.addEventListener('focus', () => { (onto.querySelector('input') as HTMLInputElement).checked = true; });
    } else {
      parts.push(field(t('ie.toLayer'), one));
    }

    if (pv.kind === 'txt') {
      const orderSel = h('select', { class: 'input' },
        h('option', { value: 'nyxzc', selected: order === 'nyxzc' }, t('ie.orderYX')),
        h('option', { value: 'nxyzc', selected: order === 'nxyzc' }, t('ie.orderXY'))) as HTMLSelectElement;
      orderSel.addEventListener('change', () => { order = orderSel.value; setPref('import-order', order); void preview(); });
      parts.push(field(`${t('ie.columns')} (${t(`ie.sep.${pv.separator}` as Key)})`, orderSel));
      if (pv.sample?.length) {
        parts.push(h('table', { class: 'ie-table mono' },
          h('thead', {}, h('tr', {}, ...[t('ie.line'), t('props.number'), 'Y', 'X', 'Z', t('props.code')].map((x) => h('th', {}, x)))),
          h('tbody', {}, ...pv.sample.map((s) => h('tr', {}, h('td', {}, String(s.line)), h('td', {}, s.number == null ? t('ie.newNumber') : String(s.number)),
            h('td', {}, (-s.p[0]).toFixed(3)), h('td', {}, (-s.p[1]).toFixed(3)), h('td', {}, s.p[2].toFixed(3)), h('td', {}, s.code || '–'))))));
      }
      if (pv.header) parts.push(h('p', { class: 'ie-note' }, t('ie.header')));
      if (pv.unnumbered) parts.push(h('p', { class: 'ie-note' }, `${t('ie.unnumbered')}: ${fmtInt(pv.unnumbered)}`));
      if (pv.duplicates) parts.push(h('p', { class: 'ie-warn' }, `${t('ie.duplicates')}: ${fmtInt(pv.duplicates)}`));
      if (pv.errorCount) {
        parts.push(h('div', { class: 'ie-warn' }, `${t('ie.badLines')}: ${fmtInt(pv.errorCount)}`,
          h('ul', { class: 'ie-errors mono' }, ...(pv.errors ?? []).map((e) => h('li', {}, `${e.line}: ${e.text}`)))));
      }
    }

    // Heights for flat data.
    const z = ctx.centerHeight();
    const lift = checkbox(t('ie.lift'), pv.flat && z != null);
    const height = h('input', { class: 'input ie-height mono', value: z != null ? z.toFixed(3) : '', inputmode: 'decimal' }) as HTMLInputElement;
    if (pv.flat) parts.push(h('div', { class: 'ie-group' }, h('p', { class: 'ie-note' }, t('ie.flat')), h('div', { class: 'ie-inline' }, lift.el, height, 'm')));

    details.replaceChildren(...parts);
    options = () => ({
      layerMode: layerMode(), layerId: one.value,
      height: pv.flat && lift.input.checked ? height.value.trim() : '',
      order,
    });
    duplicates = pv.kind === 'txt' ? pv.duplicates ?? 0 : 0;
    go.disabled = !pv.count || pv.count > pv.max;
  };

  file.addEventListener('change', () => void preview());
  go.addEventListener('click', async () => {
    const f = file.files?.[0];
    if (!f) return;
    // Numbers the project has already: ask whether those points get new ones.
    const renumber = duplicates ? await askRenumber(duplicates) : 'no';
    if (renumber === null) return;
    const form = new FormData();
    for (const [k, v] of Object.entries(options())) form.append(k, v);
    form.append('renumber', renumber);
    form.append('file', f);
    go.disabled = true;
    go.textContent = t('ie.importing');
    try {
      const r = await api.importFile(ctx.projectId, form);
      dlg.close();
      toast(`${t('ie.done')}: ${fmtInt(r.created)}${r.layers ? ` · ${t('ie.newLayers')}: ${fmtInt(r.layers)}` : ''}${r.renumbered ? ` · ${t('ie.renumbered')}: ${fmtInt(r.renumbered)}` : ''}`, 'ok');
      await ctx.model.load();
      if (r.extent) ctx.fit(r.extent.min, r.extent.max);
    } catch (e) {
      go.disabled = false;
      go.textContent = t('ie.import');
      toast((e as Error).message, 'error', 8000);
    }
  });
  file.click();
}

/** "These point numbers exist already – rename?": 'yes', 'no' (keep them) or null (back to the dialog). */
function askRenumber(n: number): Promise<'yes' | 'no' | null> {
  return new Promise((resolve) => {
    let answer: 'yes' | 'no' | null = null;
    const yes = h('button', { class: 'btn primary', type: 'button' }, t('ie.renumberYes'));
    const no = h('button', { class: 'btn', type: 'button' }, t('ie.renumberNo'));
    const back = h('button', { class: 'btn', type: 'button' }, t('common.cancel'));
    const dlg = modal({
      title: t('ie.renumberTitle'), body: h('p', { class: 'ie-ask' }, t('ie.renumberText').replace('{}', fmtInt(n))),
      actions: [back, no, yes], onClose: () => resolve(answer),
    });
    yes.addEventListener('click', () => { answer = 'yes'; dlg.close(); });
    no.addEventListener('click', () => { answer = 'no'; dlg.close(); });
    back.addEventListener('click', () => dlg.close());
  });
}

// ---- export -------------------------------------------------------------------------------------
export function openExport(ctx: Ctx) {
  const saved = getPref<Record<string, unknown>>('export') ?? {};
  const body = h('div', { class: 'ie' });
  const fmt = h('div', { class: 'ie-inline' }, radio('ex-format', 'dxf', 'DXF', saved.format !== 'txt'), radio('ex-format', 'txt', 'TXT', saved.format === 'txt'));

  const layers = ctx.model.layers;
  const boxes = layers.map((l) => ({ l, c: checkbox(l.ownerId != null ? `${l.name} (${l.ownerName ?? ''})` : l.name, ctx.model.isVisible(l.id)) }));
  const all = h('button', { class: 'btn small', type: 'button' }, t('ex.allLayers'));
  all.addEventListener('click', () => { const on = !boxes.every((b) => b.c.input.checked); for (const b of boxes) b.c.input.checked = on; });
  const sel = ctx.selectedIds();
  const onlySel = checkbox(`${t('ex.onlySelected')} (${fmtInt(sel.length)})`, sel.length > 0);
  if (!sel.length) onlySel.input.disabled = true;

  const mode = h('div', { class: 'ie-inline' }, radio('ex-mode', '3d', t('ex.mode3d'), saved.mode !== '2d'), radio('ex-mode', '2d', t('ex.mode2d'), saved.mode === '2d'));
  const lab = (saved.labels ?? {}) as Record<string, boolean>;
  const lNumber = checkbox(t('props.number'), lab.number ?? true);
  const lHeight = checkbox(t('ex.height'), lab.height ?? true);
  const lCode = checkbox(t('props.code'), lab.code ?? true);
  const textHeight = h('input', { class: 'input ie-height mono', value: String(saved.textHeight ?? 0.25), inputmode: 'decimal' }) as HTMLInputElement;
  const dxfPart = h('div', { class: 'ie-group' }, field(t('ex.dxfKind'), mode),
    h('div', { class: 'field' }, h('span', {}, t('ex.labels')), h('div', { class: 'ie-inline' }, lNumber.el, lHeight.el, lCode.el)),
    h('div', { class: 'ie-inline' }, h('span', { class: 'ie-dim' }, t('ex.textHeight')), textHeight, 'm'));
  const sep = h('select', { class: 'input' }, ...['space', 'tab', 'comma', 'semicolon'].map((s) =>
    h('option', { value: s, selected: (saved.separator ?? 'space') === s }, t(`ie.sep.${s}` as Key)))) as HTMLSelectElement;
  const txtPart = h('div', { class: 'ie-group' }, field(t('ex.separator'), sep));

  const show = () => { const dxf = picked(fmt, 'ex-format') !== 'txt'; dxfPart.hidden = !dxf; txtPart.hidden = dxf; };
  fmt.addEventListener('change', show);
  show();

  body.append(field(t('ex.format'), fmt),
    h('div', { class: 'field' }, h('span', { class: 'ie-row' }, t('ex.layers'), all), h('div', { class: 'ie-layers' }, ...boxes.map((b) => b.c.el))),
    onlySel.el, dxfPart, txtPart);
  const go = h('button', { class: 'btn primary', type: 'button' }, t('ex.export')) as HTMLButtonElement;
  const cancel = h('button', { class: 'btn', type: 'button' }, t('common.cancel'));
  const dlg = modal({ title: t('ex.title'), body, actions: [cancel, go], wide: true });
  cancel.addEventListener('click', () => dlg.close());

  go.addEventListener('click', async () => {
    const format = picked(fmt, 'ex-format') === 'txt' ? 'txt' : 'dxf';
    const req = {
      format, layerIds: boxes.filter((b) => b.c.input.checked).map((b) => b.l.id),
      ids: onlySel.input.checked ? sel : undefined,
      mode: picked(mode, 'ex-mode') === '2d' ? '2d' : '3d',
      labels: { number: lNumber.input.checked, height: lHeight.input.checked, code: lCode.input.checked },
      textHeight: Number(textHeight.value.replace(',', '.')) || 0.25, separator: sep.value,
    };
    setPref('export', { format, mode: req.mode, labels: req.labels, textHeight: req.textHeight, separator: req.separator });
    if (!req.layerIds.length) { toast(t('ex.noLayers'), 'error'); return; }
    go.disabled = true;
    try {
      await api.exportFile(ctx.projectId, req);
      dlg.close();
    } catch (e) {
      go.disabled = false;
      toast((e as Error).message, 'error', 8000);
    }
  });
}
