// Display panel: how the point clouds look. Point shape, size, colour mode, Eye-Dome Lighting and quality (point
// budget, detail further away).
// (How the drawing looks is in the CAD settings panel.) Settings are a personal viewing preference.
import { clearPref, flushPrefs, getPref, setPref } from '../prefs';
import { h, note } from '../dom';
import { t, type Key } from '../i18n';
import {
  BRIGHTNESS_RANGE, BUDGET_RANGE, COLOR_MODES, DETAIL_RANGE, DEFAULT_DISPLAY, EDL_RADIUS_RANGE, EDL_STRENGTH_RANGE, HEIGHT_BANDS, HEIGHT_FROM, PARCEL_RANGES, SHADE_RANGE, SKIES, normalizeDisplay, SHAPES, SIZE_MODES,
  SIZE_RANGE, type DisplaySettings,
} from '../viewer/display';
import type { PointView } from '../viewer/pointview';
import { CLASSES } from '../viewer/classes';
import { section, seg, slider } from './controls';
import { replaceKeepingScroll } from '../keepscroll';
import { classicUi } from '../uimode';

export class DisplayPanel {
  readonly element = h('div', { class: 'panel display-panel' });
  private settings: DisplaySettings;
  private view: PointView | null = null;
  private readonly key: string;

  constructor(userId: number) {
    this.key = `tp-display-v1-${userId}`;
    let saved: unknown = getPref('display');
    if (saved === undefined) { try { saved = JSON.parse(localStorage.getItem(this.key) ?? 'null'); } catch { saved = null; } }
    this.settings = normalizeDisplay(saved);
    this.render();
  }

  /** Smooth edges: the view is created with it, so a change is saved first and then the page reloads. */
  private smoothToggle() {
    const box = h('input', { type: 'checkbox', checked: this.settings.smoothEdges }) as HTMLInputElement;
    box.addEventListener('change', async () => {
      box.disabled = true;
      this.set('smoothEdges', box.checked);
      await flushPrefs();
      location.reload();
    });
    return h('label', { class: 'check', title: t('display.smoothEdgesHint') }, box, h('span', {}, t('display.smoothEdges')));
  }

  /** Smooth edges as saved: the 3D view is created with it (changing it reloads the page). */
  get smoothEdges(): boolean { return this.settings.smoothEdges; }

  /** Connect to the 3D view: apply the settings now and refresh when scans (and so colour modes) change. */
  attach(view: PointView) {
    this.view = view;
    view.applyDisplay(this.settings);
    view.onScansChanged(() => this.render());
    this.render();
  }

  private set<K extends keyof DisplaySettings>(k: K, v: DisplaySettings[K]) {
    this.settings = normalizeDisplay({ ...this.settings, [k]: v });
    setPref('display', this.settings);
    try { localStorage.setItem(this.key, JSON.stringify(this.settings)); } catch { /* storage blocked */ }
    this.view?.applyDisplay(this.settings);
    this.render();
  }

  private reset() {
    this.settings = { ...DEFAULT_DISPLAY };
    clearPref('display');
    try { localStorage.removeItem(this.key); } catch { /* ignore */ }
    this.view?.applyDisplay(this.settings);
    this.render();
  }

  /** The classes with their colours; untick to hide a class. */
  private legend() {
    const hidden = this.settings.hiddenClasses;
    return h('div', { class: 'class-legend' }, ...CLASSES.map((c) => {
      const box = h('input', { type: 'checkbox', checked: !hidden.includes(c.code) }) as HTMLInputElement;
      box.addEventListener('change', () => this.set('hiddenClasses', box.checked ? hidden.filter((x) => x !== c.code) : [...hidden, c.code]));
      return h('label', { class: 'check class-row' }, box, h('span', { class: 'class-swatch', style: `background:${c.color}` }),
        h('span', {}, t(`class.${c.key}` as Key)), h('span', { class: 'faint' }, String(c.code)));
    }));
  }

  /** The scans with their colours (scan colour mode). */
  private scanLegend() {
    const rgb = (c: [number, number, number]) => `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`;
    return h('div', { class: 'class-legend' }, ...(this.view?.scanLegend() ?? []).map((s) =>
      h('div', { class: 'class-row' }, h('span', { class: 'class-swatch', style: `background:${rgb(s.color)}` }), h('span', {}, s.name))));
  }

  /** Height options: bands, and from sea level or from the ground. */
  private heightOptions() {
    const s = this.settings;
    const status = s.heightFrom === 'ground' ? this.view?.groundStatus() ?? 'building' : null;
    return h('div', {},
      h('div', { class: 'field' }, h('span', {}, t('display.heightFrom')),
        seg(HEIGHT_FROM, s.heightFrom, (v) => t(`display.heightFrom.${v}` as Key), (v) => this.set('heightFrom', v))),
      h('div', { class: 'field' }, h('span', {}, t('display.heightBand')),
        seg(HEIGHT_BANDS, s.heightBand as (typeof HEIGHT_BANDS)[number], (v) => (v === 0 ? t('display.heightBand.off') : `${v} m`), (v) => this.set('heightBand', v))),
      status && status !== 'ready' ? note(t(status === 'building' ? 'display.groundBuilding' : 'display.groundFailed')) : null);
  }

  render() {
    const s = this.settings;
    const available = this.view?.colorModes() ?? COLOR_MODES;
    const shown = this.view?.shownColorMode() ?? s.color;
    const shadeToggle = h('input', { type: 'checkbox', checked: s.shading });
    shadeToggle.addEventListener('change', () => this.set('shading', (shadeToggle as HTMLInputElement).checked));
    const edlToggle = h('input', { type: 'checkbox', checked: s.edl });
    edlToggle.addEventListener('change', () => this.set('edl', edlToggle.checked));
    const denseToggle = h('input', { type: 'checkbox', checked: s.denseView });
    const parcelsToggle = h('input', { type: 'checkbox', checked: s.parcels });
    parcelsToggle.addEventListener('change', () => this.set('parcels', parcelsToggle.checked));
    denseToggle.addEventListener('change', () => this.set('denseView', denseToggle.checked));

    const pointsClassic = section(t('display.points'),
          this.smoothToggle(),
          h('div', { class: 'field' }, h('span', {}, t('display.shape')),
            seg(SHAPES, s.shape, (v) => t(`display.shape.${v}` as Key), (v) => this.set('shape', v))),
          h('div', { class: 'field' }, h('span', {}, t('display.sizeMode')),
            seg(SIZE_MODES, s.sizeMode, (v) => t(`display.sizeMode.${v}` as Key), (v) => this.set('sizeMode', v))),
          slider(t('display.size'), s.size, SIZE_RANGE, (v) => (s.sizeMode === 'fixed' ? `${v.toFixed(2)} px` : `× ${v.toFixed(2)}`), (v) => this.set('size', v)));
    const pointsBasic = section(t('display.points'),
          h('div', { class: 'field' }, h('span', {}, t('display.shape')),
            seg(SHAPES, s.shape, (v) => t(`display.shape.${v}` as Key), (v) => this.set('shape', v))),
          h('div', { class: 'field' }, h('span', {}, t('display.sizeMode')),
            seg(SIZE_MODES, s.sizeMode, (v) => t(`display.sizeMode.${v}` as Key), (v) => this.set('sizeMode', v))),
          slider(t('display.size'), s.size, SIZE_RANGE, (v) => (s.sizeMode === 'fixed' ? `${v.toFixed(2)} px` : `× ${v.toFixed(2)}`), (v) => this.set('size', v)));
    const colour = section(t('display.color'),
          seg(COLOR_MODES, s.color, (v) => t(`display.color.${v}` as Key), (v) => this.set('color', v), (v) => available.includes(v), t('display.colorMissing')),
          shown !== s.color ? note(t('display.colorFallback')) : null,
          shown === 'classification' ? this.legend() : null,
          // Unticked classes stay hidden in the other colour modes too: say so, with a way to show them again.
          shown !== 'classification' && available.includes('classification') && s.hiddenClasses.length
            ? h('div', { class: 'field faint' }, h('span', {}, t('display.classesHidden').replace('{}', String(s.hiddenClasses.length))),
              h('button', { class: 'btn small', type: 'button', onclick: () => this.set('hiddenClasses', []) }, t('display.showAllClasses')))
            : null,
          shown === 'height' ? this.heightOptions() : null,
          shown === 'scan' ? this.scanLegend() : null,
          slider(t('display.brightness'), s.brightness, BRIGHTNESS_RANGE, (v) => (v === 0 ? '0' : `${v > 0 ? '+' : '−'}${Math.round(Math.abs(v) * 100)} %`),
            (v) => this.set('brightness', v), false,
            (v) => this.view?.applyDisplay({ ...this.settings, brightness: v })));
    const shading = section(t('display.shading'),
          h('label', { class: 'check', title: t('display.shadingHint') }, shadeToggle, h('span', {}, t('display.shadingOn'))),
          slider(t('display.shadeStrength'), s.shadeStrength, SHADE_RANGE, (v) => `${Math.round(v * 100)} %`, (v) => this.set('shadeStrength', v), !s.shading,
            (v) => this.view?.applyDisplay({ ...this.settings, shadeStrength: v })),
          this.view && !this.view.anyNormals() ? note(t('display.noNormals')) : null);
    const edl = section(t('display.edl'),
          h('label', { class: 'check' }, edlToggle, h('span', {}, t('display.edlOn'))),
          slider(t('display.edlStrength'), s.edlStrength, EDL_STRENGTH_RANGE, (v) => v.toFixed(2), (v) => this.set('edlStrength', v), !s.edl),
          slider(t('display.edlRadius'), s.edlRadius, EDL_RADIUS_RANGE, (v) => v.toFixed(1), (v) => this.set('edlRadius', v), !s.edl));
    const parcels = section(t('display.parcels'),
          h('label', { class: 'check' }, parcelsToggle, h('span', {}, t('display.parcelsOn'))),
          h('div', { class: 'field' }, h('span', {}, t('display.parcelRange')),
            seg(PARCEL_RANGES, s.parcelRange, (v) => `${v} m`, (v) => this.set('parcelRange', v))));
    const sky = section(t('display.sky'),
          seg(SKIES, s.sky, (v) => t(`display.sky.${v}` as Key), (v) => this.set('sky', v)));
    const quality = section(t('display.quality'),
          slider(t('display.budget'), s.budget, BUDGET_RANGE, (v) => `${v} M`, (v) => this.set('budget', v)),
          slider(t('display.detail'), s.detail, DETAIL_RANGE, (v) => `× ${v.toFixed(2)}`, (v) => this.set('detail', v)),
          // Only when a master chose scans to densify (start page → right-click a project).
          this.view?.hasDenseScans() ? h('label', { class: 'check' }, denseToggle, h('span', {}, t('display.dense'))) : null);
    const toolbar = h('div', { class: 'panel-toolbar slim' },
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn sm ghost', type: 'button', onclick: () => this.reset() }, t('display.reset')));
    if (classicUi()) {
      replaceKeepingScroll(this.element, toolbar, h('div', { class: 'display-body' }, pointsClassic, colour, shading, edl, parcels, sky, quality));
      return;
    }
    // Simpler interface: the everyday settings, the rest in a fold (closed until opened; remembered).
    const advanced = h('details', { class: 'display-advanced', open: getPref<boolean>('display-advanced') === true },
      h('summary', {}, t('display.advanced')),
      h('section', { class: 'display-section' }, this.smoothToggle()), shading, edl, sky, quality);
    advanced.addEventListener('toggle', () => setPref('display-advanced', (advanced as HTMLDetailsElement).open));
    replaceKeepingScroll(this.element, toolbar, h('div', { class: 'display-body' }, pointsBasic, colour, parcels, advanced));
  }
}
