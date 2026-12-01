// Layers panel (Vrstvy), laid out like AutoCAD's Layer Properties Manager: a table with the current-layer mark,
// Name, On, Lock, Color, Linetype, Lineweight and Description; click a header to sort, click a row to select it,
// double-click to make it current. Toolbar: New, Delete, Set current, Properties, search; masters also import a
// DXF's layer table or apply a set from the layer library. Project / my / other people's layers stay in sections.
import {
  ArrowDown, ArrowUp, Check, FileDown, FileUp, Library, Lightbulb, LightbulbOff, Lock, LockOpen, MoreHorizontal, Pencil, Plus, Search, Trash,
} from 'lucide';
import { api, type Layer, type LayerFields, type LayerSet, type User } from '../api';
import { aciToHex, layerColor } from '../cad/aci';
import type { CadModel } from '../cad/model';
import { ask, askText, field, fmtInt, h, icon, iconButton, modal, toast } from '../dom';
import { t, type Key } from '../i18n';
import { LINETYPES, LINEWEIGHTS, lineweightLabel } from '../cad/linetypes';
import { replaceKeepingScroll } from '../keepscroll';
import { sortLayers, visibleColumns, type LayerColumn } from '../layertable';

const theme = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

const COLUMN_TITLE: Record<LayerColumn, Key> = {
  name: 'layers.name', on: 'layers.col.on', lock: 'layers.col.lock', color: 'layers.color', linetype: 'layers.linetype',
  lineweight: 'layers.lineweight', description: 'layers.description',
};

export class LayersPanel {
  readonly element = h('div', { class: 'panel layers-panel' });
  private readonly list = h('div', { class: 'layer-table', role: 'grid' });
  private readonly search = h('input', { class: 'input layer-search', type: 'search', placeholder: t('layers.search') }) as HTMLInputElement;
  private readonly model: CadModel;
  private readonly user: User;
  private sortKey: LayerColumn = 'name';
  private sortDir: 1 | -1 = 1;
  /** The row clicked last (Delete, Properties act on it). */
  private selected: number | null = null;
  private cols: LayerColumn[] = visibleColumns(320);
  private readonly delBtn: HTMLButtonElement;
  private readonly editBtn: HTMLButtonElement;
  private readonly currentBtn: HTMLButtonElement;

  constructor(model: CadModel, user: User) {
    this.model = model;
    this.user = user;
    const master = user.role === 'master';
    this.delBtn = iconButton(Trash, t('layers.delete'), () => { const l = this.selectedLayer(); if (l) void this.remove(l); });
    this.editBtn = iconButton(Pencil, t('layers.edit'), () => { const l = this.selectedLayer(); if (l) this.edit(l); });
    this.currentBtn = iconButton(Check, t('layers.setCurrent'), () => { const l = this.selectedLayer(); if (l) model.setCurrent(l.id); });
    this.element.append(
      h('div', { class: 'panel-toolbar' },
        iconButton(Plus, t('layers.new'), () => this.edit(null)), this.delBtn, this.currentBtn, this.editBtn,
        h('span', { class: 'toolbar-sep' }),
        // An empty DXF with these layers (to start a drawing in AutoCAD with them).
        iconButton(FileDown, t('export.layers'), () => {
          const a = h('a', { href: `/api/projects/${model.projectId}/layers.dxf`, download: '' });
          document.body.append(a); a.click(); a.remove();
        }),
        master ? iconButton(FileUp, t('layers.importDxf'), () => this.importDxf(), 'master') : null,
        master ? iconButton(Library, t('layers.fromLibrary'), () => this.fromLibrary(), 'master') : null,
        h('div', { class: 'spacer' }),
        h('label', { class: 'layer-search-wrap' }, icon(Search, 14), this.search)),
      this.list);
    this.search.addEventListener('input', () => this.render());
    model.onChange(() => this.render());
    // Columns that do not fit a narrow panel go (Description first); only re-drawn when the set changes.
    new ResizeObserver(() => {
      const w = this.list.clientWidth;
      if (!w) return;
      const cols = visibleColumns(w);
      if (cols.join() !== this.cols.join()) { this.cols = cols; this.render(); }
    }).observe(this.list);
    this.render();
  }

  private canEdit(l: Layer) { return this.user.role === 'master' || l.ownerId === this.user.id; }
  private selectedLayer() { return this.model.layers.find((l) => l.id === this.selected) ?? null; }

  private render() {
    const m = this.model;
    const q = this.search.value.trim().toLocaleLowerCase();
    const shown = sortLayers(m.layers.filter((l) => !q || l.name.toLocaleLowerCase().includes(q)), this.sortKey, this.sortDir,
      { on: (id) => m.isVisible(id), locked: (id) => m.isLocked(id) });
    const groups = new Map<string, Layer[]>();
    for (const l of shown) {
      const g = l.ownerId == null ? t('layers.project')
        : l.ownerId === this.user.id ? t('layers.mine') : `${t('layers.personal')} – ${l.ownerName ?? '?'}`;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g)!.push(l);
    }
    const sel = this.selectedLayer();
    if (!sel) this.selected = null;
    this.delBtn.disabled = !sel || !this.canEdit(sel) || (sel.name === '0' && sel.ownerId == null);
    this.editBtn.disabled = !sel || !this.canEdit(sel);
    this.currentBtn.disabled = !sel;
    this.list.style.setProperty('--layer-cols', this.template());
    const out: HTMLElement[] = [this.header()];
    for (const [g, ls] of groups) {
      out.push(h('div', { class: 'layer-section' }, h('span', {}, g), h('span', {}, String(ls.length))));
      for (const l of ls) out.push(this.row(l));
    }
    if (!shown.length) out.push(h('div', { class: 'panel-empty' }, t(q ? 'layers.noMatch' : 'layers.none')));
    replaceKeepingScroll(this.list, ...out);
  }

  /** Grid columns: the current mark, then the visible columns. */
  private template() {
    const w: Record<LayerColumn, string> = {
      name: 'minmax(90px, 1.4fr)', on: '40px', lock: '46px', color: 'minmax(72px, 0.7fr)', linetype: 'minmax(80px, 0.8fr)',
      lineweight: 'minmax(70px, 0.6fr)', description: 'minmax(80px, 1.2fr)',
    };
    return ['22px', ...this.cols.map((c) => w[c])].join(' ');
  }

  private header() {
    const cell = (c: LayerColumn) => {
      const active = this.sortKey === c;
      return h('button', { class: `layer-th${active ? ' sorted' : ''}`, type: 'button', title: t(COLUMN_TITLE[c]), onclick: () => {
        if (this.sortKey === c) this.sortDir = this.sortDir === 1 ? -1 : 1; else { this.sortKey = c; this.sortDir = 1; }
        this.render();
      } }, h('span', {}, t(COLUMN_TITLE[c])), active ? icon(this.sortDir === 1 ? ArrowUp : ArrowDown, 11) : null);
    };
    return h('div', { class: 'layer-tr layer-head', role: 'row' }, h('span', { class: 'layer-th', title: t('layers.status') }), ...this.cols.map(cell));
  }

  private row(l: Layer) {
    const m = this.model;
    const current = m.currentLayerId() === l.id;
    const on = m.isVisible(l.id);
    const locked = m.isLocked(l.id);
    const editable = this.canEdit(l);
    // Colour, linetype, lineweight and description open the layer's properties (where it may be changed).
    const prop = (cls: string, ...kids: (Node | string | null)[]) => h('span', {
      class: `layer-td ${cls}${editable ? ' editable' : ''}`, onclick: editable ? (e: Event) => { e.stopPropagation(); this.select(l.id); this.edit(l); } : null,
    }, ...kids);
    const cells: Record<LayerColumn, () => HTMLElement> = {
      name: () => h('span', { class: 'layer-td layer-name' }, h('span', { class: 'layer-name-text' }, l.name),
        l.count ? h('span', { class: 'layer-count faint' }, fmtInt(l.count)) : null),
      on: () => h('span', { class: 'layer-td center' }, iconButton(on ? Lightbulb : LightbulbOff, t(on ? 'layers.off' : 'layers.on'),
        (e) => { e.stopPropagation(); m.toggleOn(l.id); }, on ? 'bulb-on' : '')),
      lock: () => h('span', { class: 'layer-td center' }, iconButton(locked ? Lock : LockOpen, t(locked ? 'layers.unlock' : 'layers.lock'),
        (e) => { e.stopPropagation(); m.toggleLock(l.id); }, locked ? 'on' : '')),
      color: () => prop('layer-color', h('span', { class: 'swatch', style: `background:${layerColor(l, theme())}` }),
        h('span', { class: 'mono' }, l.trueColor != null ? `#${l.trueColor.toString(16).padStart(6, '0')}` : String(l.color))),
      linetype: () => prop('', l.linetype),
      lineweight: () => prop('', lineweightLabel(l.lineweight, t('lineweight.default'))),
      description: () => prop('faint', l.description),
    };
    const el = h('div', {
      class: `layer-tr${current ? ' current' : ''}${on ? '' : ' muted'}${this.selected === l.id ? ' selected' : ''}`, role: 'row',
      title: [l.name, l.description, l.count ? `${fmtInt(l.count)} ${t('layers.objects')}` : ''].filter(Boolean).join(' · '),
    },
    h('span', { class: 'layer-td center layer-status' }, current ? icon(Check, 14) : null),
    ...this.cols.map((c) => cells[c]()));
    el.addEventListener('click', () => this.select(l.id));
    el.addEventListener('dblclick', () => m.setCurrent(l.id));
    return el;
  }

  private select(id: number) {
    if (this.selected === id) return;
    this.selected = id;
    this.render();
  }

  private async remove(l: Layer) {
    if (!await ask(`${t('layers.deleteConfirm')}\n${l.name}`, { ok: t('common.delete'), danger: true })) return;
    try { await api.deleteLayer(l.id); this.model.removeLayer(l.id); } catch (e) { toast((e as Error).message, 'error'); }
  }

  /** New layer (l = null) or change one. */
  private edit(l: Layer | null) {
    const master = this.user.role === 'master';
    const name = h('input', { class: 'input', value: l?.name ?? '' }) as HTMLInputElement;
    let color = l?.color ?? 7;
    let trueColor: number | null = l?.trueColor ?? null;
    const preview = h('span', { class: 'swatch big' });
    const colorLabel = h('span', { class: 'mono faint' });
    const showColor = () => {
      preview.style.background = layerColor({ color, trueColor }, theme());
      colorLabel.textContent = trueColor != null ? `#${trueColor.toString(16).padStart(6, '0')}` : `ACI ${color}`;
    };
    const grid = h('div', { class: 'aci-grid' }, ...Array.from({ length: 255 }, (_, i) => i + 1).map((i) =>
      h('button', { type: 'button', class: 'aci', title: String(i), style: `background:${aciToHex(i)}`, onclick: () => { color = i; trueColor = null; showColor(); } })));
    const custom = h('input', { type: 'color', class: 'color-input', value: trueColor != null ? `#${trueColor.toString(16).padStart(6, '0')}` : '#ffffff' }) as HTMLInputElement;
    custom.addEventListener('input', () => { trueColor = parseInt(custom.value.slice(1), 16); showColor(); });
    showColor();
    const linetype = h('select', { class: 'input' }, ...[...new Set([...LINETYPES, l?.linetype ?? 'CONTINUOUS'])].map((x) =>
      h('option', { value: x, selected: x === (l?.linetype ?? 'CONTINUOUS') }, x))) as HTMLSelectElement;
    const lineweight = h('select', { class: 'input' }, ...LINEWEIGHTS.map((w) =>
      h('option', { value: String(w), selected: w === (l?.lineweight ?? -3) }, lineweightLabel(w, t('lineweight.default'))))) as HTMLSelectElement;
    const desc = h('input', { class: 'input', value: l?.description ?? '' }) as HTMLInputElement;
    const personal = h('input', { type: 'checkbox' }) as HTMLInputElement;
    const err = h('div', { class: 'error-text' });
    const isZero = l?.name === '0' && l.ownerId == null;
    if (isZero) name.disabled = true;

    const save = async () => {
      const f: LayerFields = { color, trueColor, linetype: linetype.value, lineweight: Number(lineweight.value), description: desc.value };
      if (!isZero) f.name = name.value;
      try {
        const saved = l ? await api.updateLayer(l.id, f)
          : await api.createLayer(this.model.projectId, { ...f, name: name.value, personal: master ? personal.checked : true });
        this.model.upsertLayer(saved);
        if (!l) this.model.setCurrent(saved.id);
        d.close();
      } catch (e) { err.textContent = (e as Error).message; }
    };
    const del = l && !isZero ? h('button', { class: 'btn danger', type: 'button', onclick: async () => {
      if (!await ask(`${t('layers.deleteConfirm')}\n${l.name}`, { ok: t('common.delete'), danger: true })) return;
      try { await api.deleteLayer(l.id); this.model.removeLayer(l.id); d.close(); } catch (e) { err.textContent = (e as Error).message; }
    } }, t('common.delete')) : null;

    const d = modal({
      title: l ? `${t('layers.edit')} · ${l.name}` : t('layers.new'),
      body: h('div', { class: 'layer-edit' },
        field(t('layers.name'), name),
        h('div', { class: 'field' }, h('span', {}, t('layers.color')),
          h('div', { class: 'color-row' }, preview, colorLabel, h('div', { class: 'spacer' }), h('label', { class: 'faint' }, t('layers.customColor'), ' ', custom)),
          grid),
        h('div', { class: 'two-cols' }, field(t('layers.linetype'), linetype), field(t('layers.lineweight'), lineweight)),
        field(t('layers.description'), desc),
        !l && master ? h('label', { class: 'check master-only' }, personal, h('span', {}, t('layers.personalOnly'))) : null,
        err),
      actions: [del, h('div', { class: 'spacer' }), h('button', { class: 'btn', onclick: () => d.close() }, t('common.cancel')),
        h('button', { class: 'btn primary', onclick: save }, l ? t('common.save') : t('common.create'))].filter(Boolean) as HTMLElement[],
    });
  }

  private importDxf() {
    const input = h('input', { type: 'file', accept: '.dxf' }) as HTMLInputElement;
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const r = await api.importLayers(this.model.projectId, file);
        for (const l of r.added) this.model.upsertLayer(l);
        toast(`${t('layers.imported')}: ${r.added.length} · ${t('layers.savedToLibrary')} "${r.set.name}"`, 'ok', 6000);
      } catch (e) { toast((e as Error).message, 'error'); }
    });
    input.click();
  }

  private async fromLibrary() {
    let sets: LayerSet[];
    try { sets = await api.layerSets(); } catch (e) { toast((e as Error).message, 'error'); return; }
    const body = h('div', { class: 'layer-sets' });
    const draw = () => body.replaceChildren(...(sets.length ? sets.map((s) => h('div', { class: 'tree-row' },
      h('div', { class: 'tree-main' }, h('div', { class: 'tree-label' }, s.name),
        h('div', { class: 'tree-sub faint' }, h('span', {}, `${s.layers.length} ${t('layers.layersCount')}`), h('span', {}, s.sourceName),
          h('span', {}, new Date(s.createdAt).toLocaleDateString()))),
      h('button', { class: 'btn primary', type: 'button', onclick: async () => {
        try {
          const r = await api.applyLayerSet(this.model.projectId, s.id);
          for (const l of r.added) this.model.upsertLayer(l);
          toast(`${t('layers.imported')}: ${r.added.length}`, 'ok');
          d.close();
        } catch (e) { toast((e as Error).message, 'error'); }
      } }, t('layers.apply')),
      iconButton(MoreHorizontal, t('common.rename'), async () => {
        const n = await askText(t('common.rename'), s.name, t('common.rename'));
        if (!n) return;
        try { Object.assign(s, await api.renameLayerSet(s.id, n)); draw(); } catch (e) { toast((e as Error).message, 'error'); }
      }),
      h('button', { class: 'icon-btn', type: 'button', title: t('common.delete'), onclick: async () => {
        if (!await ask(`${t('layers.setDeleteConfirm')}\n${s.name}`, { ok: t('common.delete'), danger: true })) return;
        try { await api.deleteLayerSet(s.id); sets = sets.filter((x) => x.id !== s.id); draw(); } catch (e) { toast((e as Error).message, 'error'); }
      } }, '✕')))
      : [h('div', { class: 'panel-empty' }, t('layers.libraryEmpty'))]));
    draw();
    const d = modal({ title: t('layers.library'), body: h('div', {}, body),
      actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.close'))] });
  }
}
