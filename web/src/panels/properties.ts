// Properties panel (Vlastnosti): what is selected, its layer (changeable for the whole selection, one undo step)
// and its numbers: lengths, area of closed shapes, a point's number, code and coordinates.
import type { Entity, Layer } from '../api';
import { layerColor } from '../cad/aci';
import type { CadModel } from '../cad/model';
import { summarize } from '../cad/summary';
import { fmtWhen } from '../history/describe';
import { fmtInt, h, toast } from '../dom';
import { t, type Key } from '../i18n';
import { replaceKeepingScroll } from '../keepscroll';
import { classicUi } from '../uimode';

const theme = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
const m = (v: number) => `${v.toFixed(3)} m`;
const m2 = (v: number) => `${v.toFixed(2)} m²`;
const TYPES = ['polyline', 'line', 'circle', 'point'] as const;

export class PropertiesPanel {
  readonly element = h('div', { class: 'panel properties-panel' });
  private ids: number[] = [];

  constructor(private readonly model: CadModel, private readonly userId: number, private readonly onHistory?: (id: number) => void) {
    // Not while someone types a code here (a live change elsewhere would wipe it); it catches up on leaving the field.
    model.onChange(() => { if (!this.typing()) this.render(); });
    this.render();
  }

  private typing() { const a = document.activeElement; return a instanceof HTMLInputElement && this.element.contains(a); }

  /** The selection changed. */
  show(ids: number[]) { this.ids = ids; this.render(); }

  /** Layers one may put objects on: the project's and one's own personal ones. */
  private targets(): Layer[] { return this.model.layers.filter((l) => l.ownerId == null || l.ownerId === this.userId); }

  /** Simpler interface, nothing selected: how to select, and what the drawing holds. */
  private empty() {
    const count = Object.fromEntries(TYPES.map((k) => [k, 0])) as Record<(typeof TYPES)[number], number>;
    for (const e of this.model.entities.values()) if (e.type in count) count[e.type as (typeof TYPES)[number]]++;
    const tips = (['props.tip.click', 'props.tip.shift', 'props.tip.box', 'props.tip.esc'] as const).map((k) => h('li', {}, t(k)));
    return h('div', { class: 'props-empty' },
      h('div', { class: 'panel-empty' }, t('props.none')),
      h('ul', { class: 'props-tips' }, ...tips),
      ...(TYPES.some((k) => count[k]) ? [h('div', { class: 'props-sub' }, t('props.inDrawing')),
        h('dl', { class: 'kv' }, ...TYPES.filter((k) => count[k]).flatMap((k) => [h('dt', {}, t(`cad.tool.${k}` as Key)), h('dd', { class: 'mono' }, fmtInt(count[k]))]))] : []));
  }

  private render() {
    const ents = this.ids.map((id) => this.model.entities.get(id)).filter((e): e is Entity => !!e);
    // The tab already names the panel; nothing selected is one short line, how to select is in its tooltip.
    if (!ents.length) { replaceKeepingScroll(this.element, classicUi() ? h('div', { class: 'panel-empty', title: t('props.noneHint') }, t('props.none')) : this.empty()); return; }

    const s = summarize(ents);
    const rows: [string, string][] = [];
    const one = ents.length === 1 ? ents[0] : null;
    const title = one ? t(`cad.tool.${one.type}` as Key)
      : `${t('props.objects')}: ${fmtInt(ents.length)}`;
    if (!one) for (const k of TYPES) if (s.byType[k]) rows.push([t(`cad.tool.${k}` as Key), fmtInt(s.byType[k])]);
    if (one?.type === 'point' && one.geometry.p) {
      const p = one.geometry.p;
      rows.push([t('props.number'), one.props.number != null ? String(one.props.number) : '–']);
      rows.push(['X', p[0].toFixed(3)], ['Y', p[1].toFixed(3)], ['Z', p[2].toFixed(3)]);
    }
    if (one?.type === 'circle' && one.geometry.r) {
      rows.push([t('props.radius'), m(one.geometry.r)]);
      rows.push([t('props.circumference'), m(s.length2d!)]);
    } else if (s.length2d !== undefined) {
      rows.push([t('props.length2d'), m(s.length2d)], [t('props.length3d'), m(s.length3d!)]);
    }
    if (s.area !== undefined) rows.push([t('props.area'), m2(s.area)]);
    if (one?.type === 'circle' && one.geometry.c) rows.push(['Z', one.geometry.c[2].toFixed(3)]);
    if (s.dh !== undefined) rows.push(['Δh', `${s.dh >= 0 ? '+' : '−'}${m(Math.abs(s.dh))}`]);
    if (s.vertices !== undefined) rows.push([t('props.vertices'), fmtInt(s.vertices)]);
    if (one?.type === 'polyline') rows.push([t('props.closed'), one.geometry.closed ? t('props.yes') : t('props.no')]);
    if (one) {
      rows.push([t('props.author'), one.authorName ?? '–']);
      if (one.createdAt) rows.push([t('history.drawnAt'), fmtWhen(one.createdAt)]);
      // A later change than the drawing itself: who and when.
      if (one.changedAt && one.changedAt.slice(0, 19) !== one.createdAt?.slice(0, 19)) rows.push([t('history.changedBy'), `${one.changedByName ?? '–'} · ${fmtWhen(one.changedAt)}`]);
    }

    replaceKeepingScroll(this.element, h('div', { class: 'props-body' },
      h('div', { class: 'props-title' }, title),
      this.layerField(ents),
      this.codeField(ents),
      h('dl', { class: 'kv' }, ...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', { class: 'mono' }, v)])),
      one && this.onHistory ? h('button', { class: 'btn sm props-history', type: 'button', onclick: () => this.onHistory?.(one.id) }, t('history.button')) : ''));
  }

  /** The code of the selected points (all of them get the new one). */
  private codeField(ents: Entity[]) {
    const points = ents.filter((e) => e.type === 'point');
    if (!points.length) return '';
    const codes = new Set(points.map((e) => e.props.code ?? ''));
    const same = codes.size === 1 ? [...codes][0] : null;
    const input = h('input', { class: 'props-code mono', value: same ?? '', placeholder: same == null ? t('props.various') : '', spellcheck: false, autocomplete: 'off', maxlength: 64 }) as HTMLInputElement;
    const save = () => {
      const code = input.value.trim();
      if (same != null && code === same) return;
      if (same == null && !code) return; // mixed codes left empty: nothing typed
      const moving = points.filter((e) => (e.props.code ?? '') !== code);
      if (!moving.length) return;
      this.model.changeCode(moving, code).then(
        () => toast(`${t('props.codeChanged')}: ${code || '–'} (${fmtInt(moving.length)})`),
        (err) => { toast((err as Error).message); this.render(); });
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // typing here is not a command or a shortcut
      if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
      if (e.key === 'Escape') { e.preventDefault(); input.value = same ?? ''; input.blur(); }
    });
    input.addEventListener('change', save);
    input.addEventListener('blur', () => setTimeout(() => { if (!this.typing()) this.render(); }));
    const label = points.length > 1 ? `${t('props.codeOfPoints')} (${fmtInt(points.length)})` : t('props.code');
    return h('label', { class: 'props-layer-field props-code-field' }, h('span', { class: 'props-label' }, label), input);
  }

  private layerField(ents: Entity[]) {
    const ids = new Set(ents.map((e) => e.layerId));
    const same = ids.size === 1 ? [...ids][0] : null;
    const layers = this.targets();
    const swatch = h('span', { class: 'swatch' });
    const paint = (id: number | null) => {
      const l = id != null ? this.model.layer(id) : undefined;
      swatch.style.background = l ? layerColor(l, theme()) : 'transparent';
    };
    paint(same);
    const select = h('select', { class: 'props-layer' },
      ...(same == null ? [h('option', { value: '', selected: true, disabled: true }, t('props.various'))] : []),
      // The current layer is listed even when it is someone else's personal one (it cannot be chosen again).
      ...(same != null && !layers.some((l) => l.id === same) ? [h('option', { value: String(same), selected: true, disabled: true }, this.model.layer(same)?.name ?? '?')] : []),
      ...layers.map((l) => h('option', { value: String(l.id), selected: l.id === same }, l.name))) as HTMLSelectElement;
    select.addEventListener('change', () => {
      const to = Number(select.value);
      const moving = ents.filter((e) => e.layerId !== to);
      if (!moving.length) return;
      paint(to);
      this.model.changeLayer(moving, to).then(
        () => toast(`${t('props.layerChanged')}: ${this.model.layer(to)?.name ?? ''} (${fmtInt(moving.length)})`),
        (err) => { toast((err as Error).message); this.render(); });
    });
    return h('label', { class: 'props-layer-field' }, h('span', { class: 'props-label' }, t('props.layer')), h('span', { class: 'props-layer-row' }, swatch, select));
  }
}
