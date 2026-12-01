// The symbol key popover: the "i" button at the bottom left of the 3D view opens a searchable list of the map symbol
// codes (symbolkey.ts) above it. Esc, the button again or a click outside closes it.
import { h } from './dom';
import { t } from './i18n';
import { filterSymbols, SYMBOLS } from './symbolkey';

const KEY_SVG = '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">'
  + '<circle cx="12" cy="12" r="10.5" fill="#1a73e8" stroke="#fff" stroke-width="1.5"/>'
  + '<circle cx="12" cy="7.4" r="1.6" fill="#fff"/>'
  + '<rect x="10.6" y="10.2" width="2.8" height="7.6" rx="1.2" fill="#fff"/></svg>';

export function symbolKeyButton(): HTMLElement {
  const search = h('input', { class: 'input symbol-key-search', type: 'search', placeholder: t('symbols.search'), spellcheck: false }) as HTMLInputElement;
  const list = h('div', { class: 'symbol-key-list' });
  const pop = h('div', { class: 'symbol-key-pop', role: 'dialog', 'aria-label': t('symbols.title') },
    h('div', { class: 'symbol-key-head' }, h('strong', {}, t('symbols.title')), h('span', { class: 'faint' }, 'STN 01 3411')),
    search, list);
  pop.hidden = true;
  const fill = () => {
    const shown = filterSymbols(SYMBOLS, search.value);
    list.replaceChildren(...(shown.length ? shown.map((s) => h('div', { class: 'symbol-key-row' },
      h('span', { class: 'mono symbol-key-code' }, s.code), h('span', {}, s.name)))
      : [h('div', { class: 'panel-empty' }, t('symbols.none'))]));
  };
  search.addEventListener('input', fill);
  const btn = h('button', { class: 'icon-btn symbol-key-btn', type: 'button', title: t('symbols.title'), 'aria-label': t('symbols.title') });
  // A coloured glyph on the dark button, like the map / Street View buttons beside the north arrow.
  btn.innerHTML = KEY_SVG;
  const wrap = h('div', { class: 'symbol-key' }, btn);
  // On the page itself (above every panel), just over the button.
  document.body.append(pop);
  const close = () => { pop.hidden = true; btn.classList.remove('active'); };
  const open = () => {
    fill();
    const r = btn.getBoundingClientRect();
    pop.style.left = `${Math.max(6, r.left)}px`;
    pop.style.bottom = `${innerHeight - r.top + 6}px`;
    pop.hidden = false;
    btn.classList.add('active');
    search.focus();
    search.select();
  };
  btn.addEventListener('click', () => (pop.hidden ? open() : close()));
  document.addEventListener('mousedown', (e) => { if (!pop.hidden && !wrap.contains(e.target as Node) && !pop.contains(e.target as Node)) close(); });
  pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); btn.focus(); } });
  return wrap;
}
