// Polygon cleaning (masters), like 3Dsurvey's Polygon Selection: click corners over the 3D view; dragging with the
// left button still turns the view and the wheel zooms, so each corner sticks to the cloud point clicked (or a point
// on the view ray) and the outline follows the view. Enter, a right click or a double click closes the polygon with
// the current view as its camera; its points turn red through the whole depth. Delete selected / Delete other are
// instant (a pending deletion, hidden at once; deletionsui.ts applies them to the scans later).
import type { Project, Scan } from './api';
import type { CleanBody } from './deletionsui';
import { h, toast } from './dom';
import { t } from './i18n';
import { boxCorners, reachesPolygons, type ScreenPolygon, type V3 } from './polysel';
import type { PointView } from './viewer/pointview';

export function polygonCleaner(view: PointView, project: Project, scans: () => Map<number, Scan>, add: (b: CleanBody) => Promise<boolean>) {
  let on = false;
  /** Corners of the polygon being drawn, real coordinates. */
  let draft: V3[] | null = null;
  const polys: ScreenPolygon[] = [];
  const listeners: (() => void)[] = [];
  const origin = (): V3 => (project.origin ?? [0, 0, 0]) as V3;

  // The polygon being drawn, projected every frame (an SVG over the view).
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('polyclean-draft');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  svg.append(line);
  view.element.append(svg);
  let cursor: { x: number; y: number } | null = null;

  const count = h('span', { class: 'polyclean-count' });
  const hint = h('span', { class: 'polyclean-hint faint' });
  const delBtn = h('button', { class: 'btn danger small', type: 'button', onclick: () => void clean('remove') }, t('poly.deleteSelected')) as HTMLButtonElement;
  const otherBtn = h('button', { class: 'btn small', type: 'button', onclick: () => void clean('keep') }, t('poly.deleteOther')) as HTMLButtonElement;
  const clearBtn = h('button', { class: 'btn small', type: 'button', onclick: () => clear() }, t('poly.clear')) as HTMLButtonElement;
  const bar = h('div', { class: 'polyclean-bar', hidden: true },
    h('strong', {}, t('poly.title')), count, hint, delBtn, otherBtn, clearBtn,
    h('button', { class: 'icon-btn', type: 'button', title: t('common.close'), onclick: () => toggle(false) }, '✕'));
  view.element.append(bar);

  const local = (e: MouseEvent) => { const r = view.element.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  function drawDraft() {
    if (!draft) { svg.style.display = 'none'; return; }
    const toScreen = view.screenProjector();
    const pts = draft.map(toScreen).filter((p): p is { x: number; y: number } => !!p);
    if (cursor) pts.push(cursor);
    line.setAttribute('points', pts.map((p) => `${p.x},${p.y}`).join(' '));
    svg.style.display = '';
  }
  let stopFrames: (() => void) | null = null;

  function update() {
    count.textContent = `${t('poly.count')}: ${polys.length}`;
    hint.textContent = draft ? t('poly.drawing') : t('poly.hint');
    delBtn.disabled = otherBtn.disabled = clearBtn.disabled = !polys.length || !!draft;
    bar.hidden = !on;
    view.element.classList.toggle('polyclean-on', on);
    // While drawing, the outline follows the view (it may turn and zoom).
    if (draft && !stopFrames) stopFrames = view.onFrame(drawDraft);
    if (!draft && stopFrames) { stopFrames(); stopFrames = null; }
    drawDraft();
    for (const fn of listeners) fn();
  }

  /** Close the polygon with the current view as its camera. */
  function close() {
    if (!draft) return;
    if (draft.length < 3) { toast(t('poly.tooFew'), 'error'); return; }
    const m = view.viewProjection();
    const o = origin();
    const poly: [number, number][] = [];
    for (const p of draft) {
      const x = p[0] - o[0], y = p[1] - o[1], z = p[2] - o[2];
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (!(w > 1e-9)) { toast(t('poly.behind'), 'error'); return; }
      poly.push([(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w]);
    }
    polys.push({ m, poly });
    view.setSelection(polys);
    draft = null;
    update();
  }

  function clear() {
    polys.length = 0;
    view.setSelection(null);
    draft = null;
    update();
  }

  function toggle(want = !on) {
    on = want;
    if (!on) clear();
    update();
  }

  // A left click (no drag) adds a corner; a drag turns the view as always (navigation gets it).
  view.onClick((e, pick) => {
    if (!on) return false;
    const p = local(e);
    draft = [...(draft ?? []), view.pointAtScreen(p.x, p.y, pick)];
    update();
    return true;
  }, true);
  // Right click and double click close the polygon; they never reach navigation or the drawing tools.
  view.addInterceptor((e) => {
    if (!on) return false;
    if (e.type === 'dblclick') {
      // The double click's two clicks added the same corner twice: keep one, then close.
      if (draft && draft.length >= 2) {
        const toScreen = view.screenProjector();
        const [a, b] = draft.slice(-2).map(toScreen);
        if (a && b && Math.hypot(a.x - b.x, a.y - b.y) < 4) draft.pop();
      }
      close();
      return true;
    }
    if (e.type === 'mousedown' && e.button === 2) { close(); return true; }
    return false;
  }, true);
  view.element.addEventListener('mousemove', (e) => { if (draft) { cursor = local(e); drawDraft(); } });
  view.element.addEventListener('mouseleave', () => { cursor = null; drawDraft(); });
  addEventListener('keydown', (e) => {
    if (!on || (e.target as HTMLElement | null)?.closest?.('input, textarea, select')) return;
    if (e.key === 'Escape') { if (draft) { draft = null; update(); } else toggle(false); }
    else if (e.key === 'Enter' && draft) close();
    else if (e.key === 'Backspace' && draft) { draft.pop(); if (!draft.length) draft = null; update(); }
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  /**
   * Delete the selected points ('remove') or everything else ('keep') in the scans the polygons reach: instant (hidden
   * for everyone, undoable until Apply); the tool stays on for the next selection.
   */
  async function clean(mode: 'keep' | 'remove') {
    if (!polys.length) return;
    const all = scans();
    const o = origin();
    const rel = (p: number[]): V3 => [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
    const ready = view.loadedScans().filter((s) => s.visible && all.get(s.scanId)?.status === 'ready');
    const affected = ready.filter((s) => reachesPolygons(boxCorners(rel(s.min), rel(s.max)), polys));
    if (!affected.length) { toast(t('poly.noScans'), 'error'); return; }
    if (await add({ scanIds: affected.map((s) => s.scanId), mode, polygons: [...polys] })) clear();
  }

  update();
  return {
    toggle: () => toggle(),
    off: () => { if (on) toggle(false); },
    get on() { return on; },
    onChange(fn: () => void) { listeners.push(fn); },
  };
}
