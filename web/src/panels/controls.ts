// Small form controls shared by the settings panels: segmented buttons, a labelled slider, a titled section.
import { h } from '../dom';

export const seg = <T extends string | number>(values: readonly T[], current: T, label: (v: T) => string,
  pick: (v: T) => void, enabled: (v: T) => boolean = () => true, disabledTitle?: string) =>
  h('div', { class: 'seg', role: 'radiogroup' }, ...values.map((v) => h('button', {
    type: 'button', class: `seg-btn${v === current ? ' on' : ''}`, role: 'radio', 'aria-checked': String(v === current),
    disabled: !enabled(v), title: enabled(v) ? undefined : disabledTitle, onclick: () => pick(v),
  }, label(v))));

/** A slider: `live` runs while dragging, `change` when let go. */
export const slider = (label: string, value: number, r: { min: number; max: number; step: number }, fmt: (v: number) => string,
  change: (v: number) => void, disabled = false, live?: (v: number) => void) => {
  const out = h('span', { class: 'range-value mono' }, fmt(value));
  const input = h('input', { type: 'range', class: 'range', min: String(r.min), max: String(r.max), step: String(r.step), value: String(value), disabled });
  input.addEventListener('input', () => { out.textContent = fmt(Number(input.value)); live?.(Number(input.value)); });
  input.addEventListener('change', () => change(Number(input.value)));
  return h('div', { class: `field range-field${disabled ? ' muted' : ''}` }, h('span', {}, label, out), input);
};

export const section = (title: string, ...children: (HTMLElement | null)[]) =>
  h('section', { class: 'display-section' }, h('div', { class: 'display-section-title' }, title), ...children);

export const check = (checked: boolean, label: string, change: (on: boolean) => void) => {
  const box = h('input', { type: 'checkbox', checked }) as HTMLInputElement;
  box.addEventListener('change', () => change(box.checked));
  return h('label', { class: 'check' }, box, h('span', {}, label));
};
