// First-run tour (simpler interface only): four short cards, each beside the part of the screen it explains, with a
// ring around that part. Nothing is blocked meanwhile; Skip or Done ends it for good (pref `tour-done`), View →
// "Show the tour again" replays it.
import { h } from './dom';
import { t, type Key } from './i18n';
import { setPref } from './prefs';

const STEPS: { target: string; key: string }[] = [
  { target: '.viewport', key: 'view' },
  { target: '.toolbar', key: 'tools' },
  { target: '.statusbar', key: 'snaps' },
  { target: '.dock-area', key: 'panels' },
];

let running: (() => void) | null = null;

export function startTour() {
  running?.();
  const ring = h('div', { class: 'tour-ring' });
  const card = h('div', { class: 'tour-card', role: 'dialog' });
  document.body.append(ring, card);
  let step = 0;
  const end = (done: boolean) => {
    ring.remove(); card.remove();
    removeEventListener('resize', show);
    running = null;
    if (done) setPref('tour-done', true);
  };
  running = () => end(false);
  function show() {
    const s = STEPS[step];
    const el = document.querySelector<HTMLElement>(s.target);
    const r = el?.getBoundingClientRect() ?? new DOMRect(innerWidth / 2 - 100, innerHeight / 2 - 50, 200, 100);
    Object.assign(ring.style, { left: `${r.left + 2}px`, top: `${r.top + 2}px`, width: `${r.width - 4}px`, height: `${r.height - 4}px` });
    const last = step === STEPS.length - 1;
    card.replaceChildren(
      h('div', { class: 'tour-step' }, `${step + 1} / ${STEPS.length}`),
      h('h3', {}, t(`tour.${s.key}.title` as Key)),
      h('p', {}, t(`tour.${s.key}.body` as Key)),
      h('div', { class: 'tour-actions' },
        last ? null : h('button', { class: 'btn ghost sm', type: 'button', onclick: () => end(true) }, t('tour.skip')),
        h('button', { class: 'btn primary sm', type: 'button', onclick: () => { if (last) end(true); else { step++; show(); } } },
          t(last ? 'tour.done' : 'tour.next'))));
    // Beside the part: below it when there is room, else above, else inside it near the top; kept on screen.
    const cw = 320, ch = card.offsetHeight || 160;
    let top = r.bottom + 10;
    if (top + ch > innerHeight - 8) top = r.top - ch - 10;
    if (top < 8) top = r.top + 16;
    const left = Math.min(Math.max(8, r.left + r.width / 2 - cw / 2), innerWidth - cw - 8);
    Object.assign(card.style, { left: `${left}px`, top: `${top}px`, width: `${cw}px` });
  }
  addEventListener('resize', show);
  show();
  requestAnimationFrame(show); // again once the card has its height
}
