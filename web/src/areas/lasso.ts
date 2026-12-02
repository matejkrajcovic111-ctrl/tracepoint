// Drawing a work area (masters), like Polygon cleaning: click corners over the 3D view (dragging still turns the view,
// the wheel zooms). Each corner sticks to the cloud point clicked; with none under the cursor it goes on the level of
// the previous corner. A click near another area's outline takes that outline's exact corner or a point exactly on its
// edge (areas/snap.ts), so neighbours share their border. Enter, a right click or a double click closes; the corners'
// plan coordinates go to the area dialog. Backspace takes the last corner off, Esc cancels.
import type { Area } from '../api';
import { rayPlane } from '../cad/locks';
import { h, toast } from '../dom';
import { t } from '../i18n';
import type { PointView } from '../viewer/pointview';
import { snapToAreas, type AreaSnap, type Outline, type P2 } from './snap';

type V3 = [number, number, number];
const SVG = 'http://www.w3.org/2000/svg';

export function areaLasso(view: PointView, areas: () => Area[], done: (corners: P2[]) => void) {
  let on = false;
  let draft: V3[] = [];
  let cursor: { x: number; y: number } | null = null;
  let snap: (AreaSnap & { z: number }) | null = null;
  const listeners: (() => void)[] = [];

  const svg = document.createElementNS(SVG, 'svg');
  svg.classList.add('area-lasso-draft');
  const outline = document.createElementNS(SVG, 'polygon');
  svg.append(outline);
  const glyph = h('div', { class: 'snap-glyph', hidden: true });
  const hint = h('span', { class: 'polyclean-hint faint' });
  const bar = h('div', { class: 'polyclean-bar', hidden: true },
    h('strong', {}, t('cad.tool.area')), hint,
    h('button', { class: 'icon-btn', type: 'button', title: t('common.close'), onclick: () => stop() }, '✕'));
  view.element.append(svg, glyph, bar);
  const local = (e: MouseEvent) => { const r = view.element.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  // ---- the other areas' outlines, draped on the cloud ------------------------------------------
  /** Each area's corners at the height of the cloud under them (else the area's lowest scan point). */
  let drapes: { plan: P2[]; z: number[] }[] = [];
  let drapedAt = -1;
  function drape() {
    drapedAt = view.screenStamp();
    const toScreen = view.screenProjector();
    drapes = areas().map((a) => {
      const z = a.polygon.map(([x, y]) => {
        const fallback = a.minZ ?? 0;
        const s = toScreen([x, y, fallback]);
        const hit = s ? view.pickAt(s.x, s.y)?.position : null;
        return hit && Math.hypot(hit[0] - x, hit[1] - y) <= 0.5 ? hit[2] : fallback;
      });
      return { plan: a.polygon, z };
    });
  }
  const outlines = (): Outline[] => {
    const toScreen = view.screenProjector();
    return drapes.map((d) => ({ plan: d.plan, screen: d.plan.map(([x, y], i) => toScreen([x, y, d.z[i]])) }));
  };
  /** The snap under the cursor, with its height (a corner's drape, or along the edge between two). */
  function findSnap(px: { x: number; y: number }) {
    const s = snapToAreas(px, outlines());
    if (!s) return null;
    let z = 0, best = Infinity;
    for (const d of drapes) {
      d.plan.forEach(([x, y], i) => {
        const j = (i + 1) % d.plan.length;
        const [bx, by] = d.plan[j];
        const l2 = (bx - x) ** 2 + (by - y) ** 2;
        const f = l2 ? Math.max(0, Math.min(1, ((s.p[0] - x) * (bx - x) + (s.p[1] - y) * (by - y)) / l2)) : 0;
        const dist = Math.hypot(x + f * (bx - x) - s.p[0], y + f * (by - y) - s.p[1]);
        if (dist < best) { best = dist; z = d.z[i] + f * (d.z[j] - d.z[i]); }
      });
    }
    return { ...s, z };
  }

  // ---- drawing --------------------------------------------------------------------------------
  function render() {
    const toScreen = view.screenProjector();
    const pts = draft.map(toScreen).filter((p): p is { x: number; y: number } => !!p);
    const end = snap?.px ?? cursor;
    if (end && draft.length) pts.push(end);
    outline.setAttribute('points', pts.map((p) => `${p.x},${p.y}`).join(' '));
    svg.style.display = on && pts.length ? '' : 'none';
    glyph.hidden = !on || !snap;
    if (snap) {
      glyph.dataset.kind = snap.kind === 'corner' ? 'end' : 'nea';
      glyph.textContent = t(snap.kind === 'corner' ? 'snap.end' : 'snap.nea');
      glyph.style.transform = `translate(${Math.round(snap.px.x)}px, ${Math.round(snap.px.y)}px)`;
    }
  }
  let stopFrames: (() => void) | null = null;
  function update() {
    hint.textContent = t(draft.length ? 'poly.drawing' : 'area.lassoHint');
    bar.hidden = !on;
    view.element.classList.toggle('polyclean-on', on);
    if (on && !stopFrames) stopFrames = view.onFrame(render);
    if (!on && stopFrames) { stopFrames(); stopFrames = null; }
    render();
    for (const fn of listeners) fn();
  }

  /** Where a click at px puts a corner. */
  function cornerAt(px: { x: number; y: number }, pick: { position: number[] } | null): V3 {
    const s = findSnap(px);
    if (s) return [s.p[0], s.p[1], s.z];
    if (pick) return pick.position.slice(0, 3) as V3;
    const last = draft.at(-1);
    if (last) {
      const q = rayPlane(view.rayAt(px.x, px.y), { x0: 0, y0: 0, z0: last[2], a: 0, b: 0 });
      if (q) return q;
    }
    return view.pointAtScreen(px.x, px.y, null);
  }

  function close() {
    if (draft.length < 3) { toast(t('poly.tooFew'), 'error'); return; }
    const corners = draft.map(([x, y]) => [x, y] as P2);
    stop();
    done(corners);
  }

  function start() {
    on = true;
    draft = [];
    snap = null;
    drape();
    update();
  }
  function stop() {
    on = false;
    draft = [];
    snap = null;
    cursor = null;
    update();
  }

  // A left click (no drag) adds a corner; a drag turns the view as always.
  view.onClick((e, pick) => {
    if (!on) return false;
    const px = local(e);
    draft.push(cornerAt(px, pick));
    update();
    return true;
  }, true);
  view.addInterceptor((e) => {
    if (!on) return false;
    if (e.type === 'dblclick') {
      // The double click's two clicks added the same corner twice: keep one, then close.
      if (draft.length >= 2) {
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
  view.element.addEventListener('mousemove', (e) => {
    if (!on) return;
    cursor = local(e);
    // The outlines are draped again once the view has moved and settled (not while it is being dragged).
    if (e.buttons === 0 && view.screenStamp() !== drapedAt) drape();
    snap = e.buttons === 0 ? findSnap(cursor) : null;
    render();
  });
  view.element.addEventListener('mouseleave', () => { cursor = null; snap = null; render(); });
  addEventListener('keydown', (e) => {
    if (!on || (e.target as HTMLElement | null)?.closest?.('input, textarea, select')) return;
    if (e.key === 'Escape') { if (draft.length) { draft = []; update(); } else stop(); }
    else if (e.key === 'Enter') close();
    else if (e.key === 'Backspace') { draft.pop(); update(); }
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  update();
  return {
    start,
    stop,
    get on() { return on; },
    onChange(fn: () => void) { listeners.push(fn); },
  };
}
