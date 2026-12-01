// Tiny DOM helpers: element builder, icons, modal dialogs and toasts. All text goes in as text nodes.
import { createElement, type IconNode } from 'lucide';
import { t } from './i18n';

type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, string | number | boolean | EventListener | undefined | null>;

/** Something that has happened (a fallback, a job running or failed): shown in full. */
export function note(text: string) { return h('p', { class: 'note' }, text); }

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function icon(node: IconNode, size = 16): SVGElement {
  const el = createElement(node);
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export function iconButton(node: IconNode, title: string, onClick: (e: MouseEvent) => void, extra = ''): HTMLButtonElement {
  return h('button', { class: `icon-btn ${extra}`, title, 'aria-label': title, type: 'button', onclick: onClick as EventListener }, icon(node));
}

/** autofocus: false for a window that only shows things, so typing does not land in its first field. */
export interface ModalOptions { title: string; body: Node; actions?: HTMLElement[]; wide?: boolean; onClose?: () => void; autofocus?: boolean }

export function modal({ title, body, actions = [], wide = false, onClose, autofocus = true }: ModalOptions) {
  const close = () => { backdrop.remove(); document.removeEventListener('keydown', onKey, true); onClose?.(); };
  // Esc closes the window on top only (a question asked over another window).
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || [...document.querySelectorAll('.modal-backdrop')].pop() !== backdrop) return;
    e.stopPropagation(); close();
  };
  const backdrop = h('div', { class: 'modal-backdrop' },
    h('div', { class: `modal${wide ? ' wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('header', {}, h('h2', {}, title), h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('common.close'), onclick: close }, '✕')),
      h('div', { class: 'body' }, body),
      actions.length ? h('footer', {}, ...actions) : null));
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
  document.addEventListener('keydown', onKey, true);
  document.body.append(backdrop);
  if (autofocus) (backdrop.querySelector('input, select, textarea, button.primary') as HTMLElement | null)?.focus();
  return { close, element: backdrop };
}

/**
 * A question in tracepoint's own window instead of the browser's confirm(): true when the user agrees. ok: the
 * button's text (say what happens: Delete, Cancel upload…); danger: it cannot be undone.
 */
export function ask(message: string, { ok, danger = false, title = '' }: { ok: string; danger?: boolean; title?: string }): Promise<boolean> {
  return new Promise((resolve) => {
    let answer = false;
    const yes = h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, type: 'button' }, ok);
    const d = modal({
      title: title || ok,
      body: h('p', { class: 'ask-text' }, message),
      actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, t('common.cancel')), yes],
      onClose: () => resolve(answer),
      autofocus: false,
    });
    yes.addEventListener('click', () => { answer = true; d.close(); });
    yes.focus();
  });
}

/** A line of text in tracepoint's own window instead of the browser's prompt(): the text, or null when cancelled. */
export function askText(title: string, value: string, ok: string): Promise<string | null> {
  return new Promise((resolve) => {
    let answer: string | null = null;
    const input = h('input', { class: 'input', value }) as HTMLInputElement;
    const done = () => { const v = input.value.trim(); if (v) { answer = v; d.close(); } };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(); });
    const d = modal({
      title,
      body: input,
      actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, t('common.cancel')),
        h('button', { class: 'btn primary', type: 'button', onclick: done }, ok)],
      onClose: () => resolve(answer),
    });
    input.select();
  });
}

let toastHost: HTMLElement | null = null;
let messageSlot: HTMLElement | null = null;
let messageTimer: ReturnType<typeof setTimeout> | undefined;

/** Where routine messages go instead of a pop-up (the workspace's status bar, like QGIS); null to stop. */
export function setMessageSlot(el: HTMLElement | null) { messageSlot = el; }

/** A short message. Errors pop up; "done" and info messages go to the status bar when there is one. */
export function toast(message: string, kind: 'info' | 'ok' | 'error' = 'info', ms = 4500) {
  if (kind !== 'error' && messageSlot?.isConnected) {
    const slot = messageSlot;
    slot.textContent = message;
    slot.title = message;
    slot.className = `status-message ${kind}`;
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => { slot.textContent = ''; slot.title = ''; }, Math.max(ms, 8000));
    return;
  }
  toastHost ??= document.body.appendChild(h('div', { class: 'toast-host', role: 'status' }));
  const el = toastHost.appendChild(h('div', { class: `toast ${kind === 'info' ? '' : kind}` }, message));
  setTimeout(() => el.remove(), ms);
}

export function field(label: string, input: HTMLElement): HTMLLabelElement {
  return h('label', { class: 'field' }, h('span', {}, label), input);
}

export const fmtInt = (n: number | null | undefined) => (n == null ? '–' : Math.round(n).toLocaleString('en-US').replace(/,/g, ' '));
export function fmtBytes(n: number) {
  const u = ['B', 'kB', 'MB', 'GB', 'TB']; let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}
