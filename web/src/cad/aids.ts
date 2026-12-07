// Drawing aids state and their status-bar chips: object snaps (each on/off, F3 all), F8, and the Q-Lock state.
// Switches follow the user; Q-Lock lasts while Q is held.
import { h } from '../dom';
import { getLang, t, type Key } from '../i18n';
import { classicUi } from '../uimode';
import { chipCode, chipLabel, type ChipKind } from './chiplabels';
import { getPref, setPref } from '../prefs';
import { SNAP_KINDS, type SnapKind, type SnapSet } from './snaps';

export class DrawAids {
  snaps: SnapSet;
  ortho: boolean;
  /** LWT: lines drawn with their layer's lineweight (AutoCAD LWDISPLAY); off draws every line alike. */
  lwt: boolean;
  /** Q held: the locked height. */
  qLock: number | null = null;
  readonly element: HTMLElement;
  private readonly listeners: (() => void)[] = [];

  constructor() {
    const saved = (getPref<Partial<SnapSet>>('cad-snaps') ?? {}) as Record<string, unknown>;
    this.snaps = Object.fromEntries(SNAP_KINDS.map((k) => [k, saved[k] !== false])) as SnapSet;
    this.ortho = getPref<boolean>('cad-f8') ?? false;
    this.lwt = getPref<boolean>('cad-lwt') ?? false;
    this.element = h('span', { class: 'aid-chips' });
    this.render();
  }

  onChange(fn: () => void) { this.listeners.push(fn); }
  private changed() { this.render(); for (const fn of this.listeners) fn(); }

  toggleSnap(k: SnapKind) { this.snaps = { ...this.snaps, [k]: !this.snaps[k] }; setPref('cad-snaps', this.snaps); this.changed(); }
  /** F3: all snaps on, or all off when all are on. */
  toggleAll() {
    const allOn = SNAP_KINDS.every((k) => this.snaps[k]);
    this.snaps = Object.fromEntries(SNAP_KINDS.map((k) => [k, !allOn])) as SnapSet;
    setPref('cad-snaps', this.snaps);
    this.changed();
  }
  toggleOrtho() { this.ortho = !this.ortho; setPref('cad-f8', this.ortho); this.changed(); }
  toggleLwt() { this.lwt = !this.lwt; setPref('cad-lwt', this.lwt); this.changed(); }
  setQLock(z: number | null) { if (this.qLock === z) return; this.qLock = z; this.changed(); }

  get anySnap() { return SNAP_KINDS.some((k) => this.snaps[k]); }

  private render() {
    const chip = (label: string, on: boolean, title: string, onclick: () => void, extra = '') =>
      h('button', { class: `chip${on ? ' on' : ''}${extra}`, type: 'button', title, onclick, 'aria-pressed': String(on) }, label);
    // Simpler Slovak interface: Slovak names on the switches, the AutoCAD code in the hover text.
    const classic = classicUi(), lang = getLang();
    const name = (k: ChipKind) => chipLabel(k, classic, lang);
    const code = (k: ChipKind) => (name(k) === chipCode(k) ? '' : ` (${chipCode(k)})`);
    this.element.replaceChildren(
      h('span', { class: 'snap-chips' }, ...SNAP_KINDS.map((k) =>
        chip(name(k), this.snaps[k], `${t(`snap.${k}` as Key)}${code(k)} · F3`, () => this.toggleSnap(k)))),
      chip(this.qLock != null ? `${name('qlock')}  Z ${this.qLock.toFixed(3)}` : name('qlock'), this.qLock != null, `${t('aids.qlock')}${code('qlock')}`, () => {},
        this.qLock != null ? ' passive qlock-on' : ' passive'),
      chip(name('f8'), this.ortho, `${t('aids.ortho')}${code('f8')}`, () => this.toggleOrtho()),
      chip(name('lwt'), this.lwt, `${t('aids.lwt')}${code('lwt')}`, () => this.toggleLwt()));
  }
}
