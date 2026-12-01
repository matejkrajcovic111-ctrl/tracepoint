// CAD settings panel: how the drawing looks and helps while drawing. Drawing points (shape, colour, size), point
// labels (which parts, text size) and the measurement box at the cursor. Personal settings that follow the user.
import { clearPref, getPref, setPref } from '../prefs';
import { h } from '../dom';
import { t, type Key } from '../i18n';
import type { LabelParts } from '../cad/vertexpoints';
import { ALL_MEASURES, type MeasureParts } from '../cad/measure';
import { DEFAULT_POINT_STYLE, normalizePointStyle, POINT_SHAPES, POINT_SIZE, type PointStyle } from '../cad/pointstyle';
import { check, section, seg, slider } from './controls';
import { replaceKeepingScroll } from '../keepscroll';

const ALL_LABELS: LabelParts = { number: true, code: true, height: true };
export const LABEL_SIZE = { min: 8, max: 24, step: 1, default: 11 };
/** Crosshair arms as % of the view (AutoCAD's CURSORSIZE; 100 = across the whole view). */
export const CURSOR_SIZE = { min: 1, max: 100, step: 1, default: 5 };
const cursorSizeOf = (v: unknown) =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.min(CURSOR_SIZE.max, Math.max(CURSOR_SIZE.min, Math.round(v))) : CURSOR_SIZE.default);

function flags<T extends string>(v: unknown, keys: readonly T[]): Record<T, boolean> {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return Object.fromEntries(keys.map((k) => [k, o[k] !== false])) as Record<T, boolean>;
}
const labelSizeOf = (v: unknown) =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.min(LABEL_SIZE.max, Math.max(LABEL_SIZE.min, Math.round(v))) : LABEL_SIZE.default);

export class CadSettingsPanel {
  readonly element = h('div', { class: 'panel display-panel cad-settings' });
  private labels: LabelParts;
  private labelSize: number;
  private pointStyle: PointStyle;
  private measures: MeasureParts;
  private cursor: number;
  private readonly labelListeners: ((p: LabelParts, size: number) => void)[] = [];
  private readonly styleListeners: ((s: PointStyle) => void)[] = [];

  constructor() {
    this.labels = flags(getPref('cad-labels'), ['number', 'code', 'height'] as const);
    this.labelSize = labelSizeOf(getPref('cad-label-size'));
    this.pointStyle = normalizePointStyle(getPref('cad-points'));
    this.measures = flags(getPref('cad-measure'), ['d', 's', 'dh', 'slope'] as const);
    this.cursor = cursorSizeOf(getPref('cad-cursor-size'));
    this.render();
  }

  /** Which parts of the point labels are shown, and their text size in px. */
  get labelParts(): LabelParts { return { ...this.labels }; }
  get labelTextSize() { return this.labelSize; }
  onLabels(fn: (p: LabelParts, size: number) => void) { this.labelListeners.push(fn); }

  /** Which values the measurement box at the cursor shows. */
  get measureParts(): MeasureParts { return { ...this.measures }; }

  /** Crosshair size in % of the view. */
  get cursorSize() { return this.cursor; }

  /** How drawn points look. */
  get points(): PointStyle { return { ...this.pointStyle }; }
  onPoints(fn: (s: PointStyle) => void) { this.styleListeners.push(fn); }

  private tellPoints(s: PointStyle) { for (const fn of this.styleListeners) fn(s); }
  private tellLabels(size = this.labelSize) { for (const fn of this.labelListeners) fn(this.labelParts, size); }

  private setPoints(s: PointStyle) {
    this.pointStyle = normalizePointStyle(s);
    setPref('cad-points', this.pointStyle);
    this.tellPoints(this.points);
    this.render();
  }

  private setLabels(p: LabelParts, size = this.labelSize) {
    this.labels = p;
    this.labelSize = labelSizeOf(size);
    setPref('cad-labels', p);
    setPref('cad-label-size', this.labelSize);
    this.tellLabels();
    this.render();
  }

  private reset() {
    for (const k of ['cad-labels', 'cad-label-size', 'cad-points', 'cad-measure', 'cad-cursor-size']) clearPref(k);
    this.cursor = CURSOR_SIZE.default;
    this.measures = { ...ALL_MEASURES };
    this.pointStyle = { ...DEFAULT_POINT_STYLE };
    this.tellPoints(this.points);
    this.labels = { ...ALL_LABELS };
    this.labelSize = LABEL_SIZE.default;
    this.tellLabels();
    this.render();
  }

  render() {
    const ps = this.pointStyle;
    const lastColor = ps.color ?? '#ff3b30';
    const colorInput = h('input', { type: 'color', class: 'color-input', value: lastColor, title: t('display.pointColor.own') }) as HTMLInputElement;
    // While choosing, the points follow live; the choice is saved when the picker closes.
    colorInput.addEventListener('input', () => this.tellPoints({ ...ps, color: colorInput.value }));
    colorInput.addEventListener('change', () => this.setPoints({ ...ps, color: colorInput.value }));

    const labelToggle = (part: keyof LabelParts) =>
      check(this.labels[part], t(`display.label.${part}` as Key), (on) => this.setLabels({ ...this.labels, [part]: on }));
    const measureToggle = (part: keyof MeasureParts) =>
      check(this.measures[part], t(`measure.${part}` as Key), (on) => { this.measures = { ...this.measures, [part]: on }; setPref('cad-measure', this.measures); });

    replaceKeepingScroll(this.element, 
      h('div', { class: 'panel-toolbar slim' },
        h('div', { class: 'spacer' }),
        h('button', { class: 'btn sm ghost', type: 'button', onclick: () => this.reset() }, t('display.reset'))),
      h('div', { class: 'display-body' },
        section(t('display.drawPoints'),
          h('div', { class: 'field' }, h('span', {}, t('display.pointShape')),
            seg(POINT_SHAPES, ps.shape, (v) => t(`display.pointShape.${v}` as Key), (v) => this.setPoints({ ...ps, shape: v }))),
          h('div', { class: 'field' }, h('span', {}, t('display.pointColor')),
            h('div', { class: 'point-color' },
              seg(['layer', 'own'] as const, ps.color ? 'own' : 'layer', (v) => t(`display.pointColor.${v}` as Key),
                (v) => this.setPoints({ ...ps, color: v === 'own' ? (ps.color ?? lastColor) : null })),
              colorInput)),
          slider(t('display.pointSize'), ps.size, POINT_SIZE, (v) => `${v} px`, (v) => this.setPoints({ ...ps, size: v }), false,
            (v) => this.tellPoints({ ...ps, size: v }))),
        section(t('display.labels'),
          h('div', { class: 'label-parts' }, labelToggle('number'), labelToggle('code'), labelToggle('height')),
          slider(t('display.labelSize'), this.labelSize, LABEL_SIZE, (v) => `${v} px`, (v) => this.setLabels(this.labels, v), false,
            (v) => this.tellLabels(v))),
        section(t('measure.title'),
          h('div', { class: 'measure-parts' }, measureToggle('d'), measureToggle('s'), measureToggle('dh'), measureToggle('slope'))),
        section(t('display.cursor'),
          slider(t('display.cursorSize'), this.cursor, CURSOR_SIZE, (v) => `${v} %`,
            (v) => { this.cursor = cursorSizeOf(v); setPref('cad-cursor-size', this.cursor); }, false,
            (v) => { this.cursor = cursorSizeOf(v); }))));
  }
}
