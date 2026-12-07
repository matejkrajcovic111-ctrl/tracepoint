// Editing a work area (masters): its outline shows a handle on every corner and a "+" in the middle of every edge.
// Click a handle, then its new place: the corner moves, and the other areas' corners on it (shared border) move with
// it. Click a "+": a new corner there (also into the neighbour sharing that edge) that then moves like any corner.
// A clicked handle is selected: Delete removes it (and the shared ones). Move area: a base point, then the target.
// Snapping as in the area lasso. Each step is saved at once (all changed areas together); Ctrl+Z / Ctrl+Y undo and
// redo this session's steps. Esc cancels a move in progress, else ends editing.
import type { Area } from '../api';
import { rayPlane } from '../cad/locks';
import { h, toast } from '../dom';
import { t } from '../i18n';
import type { PointView } from '../viewer/pointview';
import { DrapeCache } from './drape';
import { editKey } from './editkeys';
import { collapse, deleteCorner, heightsByCorner, insertCorner, moveCorner, translate, type Shapes } from './shape';
import { snapToAreas, type Outline, type P2 } from './snap';

type V3 = [number, number, number];
type Px = { x: number; y: number };
export type ShapeSave = (list: { id: number; polygon: P2[] }[]) => Promise<unknown>;
const SVG = 'http://www.w3.org/2000/svg';
const HIT = 9; // px: how close a click must be to a handle

export function areaEditor(view: PointView, areas: () => Area[], save: ShapeSave) {
  let id: number | null = null;
  /** A corner being moved: the outlines it starts from (with an inserted corner already in), and which corner. */
  let grab: { base: Shapes; index: number; z: number; extra: Set<number> } | null = null;
  let selected: number | null = null;
  let moving: { base: V3 | null } | null = null;
  let cursor: Px | null = null;
  let busy = false;
  const undo: { before: Shapes; after: Shapes }[] = [];
  const redo: { before: Shapes; after: Shapes }[] = [];
  const listeners: (() => void)[] = [];

  const svg = document.createElementNS(SVG, 'svg');
  svg.classList.add('area-lasso-draft', 'area-edit');
  const glyph = h('div', { class: 'snap-glyph', hidden: true });
  const title = h('strong', {});
  const hint = h('span', { class: 'polyclean-hint faint' });
  const moveBtn = h('button', { class: 'btn small', type: 'button', onclick: () => { grab = null; moving = moving ? null : { base: null }; update(); } }, t('area.moveArea'));
  const bar = h('div', { class: 'polyclean-bar', hidden: true }, title, hint, moveBtn,
    h('button', { class: 'icon-btn', type: 'button', title: t('common.close'), onclick: () => stop() }, '✕'));
  view.element.append(svg, glyph, bar);
  const local = (e: MouseEvent): Px => { const r = view.element.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  const all = (): Shapes => new Map(areas().map((a) => [a.id, a.polygon.map(([x, y]) => [x, y] as P2)]));
  const current = () => areas().find((a) => a.id === id) ?? null;

  // ---- heights: each corner's ground, picked once (drape.ts) -----------------------------------
  const cache = new DrapeCache();
  let lastDrape = 0;
  function drape(force = false) {
    const now = performance.now();
    if (!force && now - lastDrape < 200) return;
    lastDrape = now;
    cache.update(areas(), view.screenProjector(), (x, y) => (view.pickAt(x, y)?.position as V3 | undefined) ?? null);
  }
  const heightsOf = (aid: number) => { const a = areas().find((x) => x.id === aid); return a ? cache.heights(a) : []; };

  // ---- where the cursor puts a corner -----------------------------------------------------------
  function findSnap(px: Px) {
    const toScreen = view.screenProjector();
    const outlines: Outline[] = areas().filter((a) => a.id !== id).map((a) => {
      const z = cache.heights(a);
      return { plan: a.polygon, screen: a.polygon.map(([x, y], i) => toScreen([x, y, z[i]])) };
    });
    return snapToAreas(px, outlines);
  }
  function placeAt(px: Px, pick: { position: number[] } | null, z: number): { p: P2; snapped: ReturnType<typeof findSnap> } {
    const s = findSnap(px);
    if (s) return { p: [s.p[0], s.p[1]], snapped: s };
    if (pick) return { p: [pick.position[0], pick.position[1]], snapped: null };
    const q = rayPlane(view.rayAt(px.x, px.y), { x0: 0, y0: 0, z0: z, a: 0, b: 0 }) ?? view.pointAtScreen(px.x, px.y, null);
    return { p: [q[0], q[1]], snapped: null };
  }

  /** The outlines shown now: during a move, the outlines as they would be saved. */
  function preview(): Shapes {
    const base = grab?.base ?? all();
    if (grab && cursor && id != null) {
      const { p } = placeAt(cursor, null, grab.z);
      return new Map([...base, ...moveCorner(base, id, grab.index, p)]);
    }
    return base;
  }

  // ---- drawing ---------------------------------------------------------------------------------
  let handles: { kind: 'corner' | 'plus'; index: number; px: Px }[] = [];
  function render() {
    svg.replaceChildren();
    handles = [];
    const a = current();
    if (id == null || !a) { svg.style.display = 'none'; glyph.hidden = true; return; }
    svg.style.display = '';
    const toScreen = view.screenProjector();
    const shapes = preview();
    const poly = shapes.get(id) ?? a.polygon;
    const zs = heightsOf(id);
    const zAt = (i: number) => zs[i] ?? zs[0] ?? a.minZ ?? 0;
    // Corners after an inserted one sit one index later than their stored heights.
    const ins = grab && grab.base.get(id)!.length > a.polygon.length ? grab.index : -1;
    const z = (i: number) => (ins < 0 || i < ins ? zAt(i) : i === ins ? grab!.z : zAt(i - 1));
    const pts = poly.map(([x, y], i) => toScreen([x, y, z(i)]));
    // Neighbours changed by the move show dashed too.
    for (const [other, q] of shapes) {
      if (other === id || !grab || q === grab.base.get(other)) continue;
      // By corner, not index: a corner inserted into the shared edge shifts the neighbour's indices.
      const stored = areas().find((x) => x.id === other)?.polygon ?? q;
      const oz = heightsByCorner(q, stored, heightsOf(other), grab.z);
      const s = q.map(([x, y], i) => toScreen([x, y, oz[i]]));
      if (s.every(Boolean)) { const pl = document.createElementNS(SVG, 'polygon'); pl.classList.add('neighbour'); pl.setAttribute('points', s.map((p) => `${p!.x},${p!.y}`).join(' ')); svg.append(pl); }
    }
    if (pts.every(Boolean)) {
      const pl = document.createElementNS(SVG, 'polygon');
      pl.setAttribute('points', pts.map((p) => `${p!.x},${p!.y}`).join(' '));
      svg.append(pl);
    }
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length];
      if (p && q && !grab && !moving) {
        const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
        handles.push({ kind: 'plus', index: i, px: m });
        const c = document.createElementNS(SVG, 'text');
        c.classList.add('plus'); c.setAttribute('x', String(m.x)); c.setAttribute('y', String(m.y)); c.textContent = '+';
        svg.append(c);
      }
      if (!p) return;
      handles.push({ kind: 'corner', index: i, px: p });
      const r = document.createElementNS(SVG, 'rect');
      r.setAttribute('x', String(p.x - 5)); r.setAttribute('y', String(p.y - 5)); r.setAttribute('width', '10'); r.setAttribute('height', '10');
      if (i === selected || i === grab?.index) r.classList.add('on');
      svg.append(r);
    });
    const s = grab && cursor ? findSnap(cursor) : null;
    glyph.hidden = !s;
    if (s) {
      glyph.dataset.kind = s.kind === 'corner' ? 'end' : 'nea';
      glyph.textContent = t(s.kind === 'corner' ? 'snap.end' : 'snap.nea');
      glyph.style.transform = `translate(${Math.round(s.px.x)}px, ${Math.round(s.px.y)}px)`;
    }
  }
  let stopFrames: (() => void) | null = null;
  function update() {
    const on = id != null;
    title.textContent = `${t('area.edit')}: ${current()?.name ?? ''}`;
    hint.textContent = t(moving ? (moving.base ? 'area.moveTo' : 'area.moveFrom') : grab ? 'area.cornerTo' : 'area.editHint');
    moveBtn.classList.toggle('active', !!moving);
    bar.hidden = !on;
    view.element.classList.toggle('polyclean-on', on);
    if (on && !stopFrames) stopFrames = view.onFrame(render);
    if (!on && stopFrames) { stopFrames(); stopFrames = null; }
    render();
    for (const fn of listeners) fn();
  }

  // ---- saving ----------------------------------------------------------------------------------
  /** Save the changed outlines; on success the step goes on the undo stack. */
  async function commit(before: Shapes, after: Shapes, record = true) {
    if (!after.size || busy) return false;
    busy = true;
    try {
      await save([...after].map(([aid, polygon]) => ({ id: aid, polygon })));
      if (record) { undo.push({ before: new Map([...after.keys()].map((k) => [k, before.get(k)!])), after }); redo.length = 0; }
      return true;
    } catch (e) {
      toast((e as Error).message, 'error', 7000);
      return false;
    } finally {
      busy = false;
      selected = null;
      update();
    }
  }
  async function step(from: typeof undo, to: typeof undo, back: boolean) {
    const s = from.pop();
    if (!s) return;
    if (await commit(back ? s.after : s.before, back ? s.before : s.after, false)) to.push(s);
    else from.push(s);
  }

  // ---- input -----------------------------------------------------------------------------------
  view.onClick((e, pick) => {
    if (id == null) return false;
    if (busy) return true;
    const px = local(e);
    if (moving) {
      const z = heightsOf(id)[0] ?? 0;
      const at = placeAt(px, pick, z).p;
      if (!moving.base) { moving.base = [at[0], at[1], z]; update(); return true; }
      const d: P2 = [at[0] - moving.base[0], at[1] - moving.base[1]];
      moving = null;
      const before = all();
      void commit(before, new Map([[id, translate(before.get(id)!, d)]]));
      return true;
    }
    if (grab) {
      const { p } = placeAt(px, pick, grab.z);
      const moved = moveCorner(grab.base, id, grab.index, p);
      const ids = new Set([...moved.keys(), ...grab.extra]);
      const after = collapse(new Map([...ids].map((k) => [k, moved.get(k) ?? grab!.base.get(k)!])));
      grab = null;
      // Onto its neighbouring corner: the two merge (said, not silent); never below 3 corners.
      if (after.tooFew) { toast(t('area.minCorners'), 'error'); update(); return true; }
      if (after.merged) toast(t('area.cornerMerged'));
      void commit(all(), after.shapes);
      return true;
    }
    let best: (typeof handles)[number] | null = null, bestD = HIT;
    for (const hd of handles) {
      const d = Math.hypot(hd.px.x - px.x, hd.px.y - px.y);
      if (d < bestD || (d === bestD && hd.kind === 'corner')) { best = hd; bestD = d; }
    }
    if (!best) { selected = null; update(); return true; }
    const zs = heightsOf(id);
    if (best.kind === 'corner') {
      selected = best.index;
      grab = { base: all(), index: best.index, z: zs[best.index] ?? 0, extra: new Set() };
    } else {
      const base = all();
      const poly = base.get(id)!;
      const [a, b] = [poly[best.index], poly[(best.index + 1) % poly.length]];
      const mid: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const withMid = insertCorner(base, id, best.index, mid);
      const z = ((zs[best.index] ?? 0) + (zs[(best.index + 1) % poly.length] ?? 0)) / 2;
      grab = { base: new Map([...base, ...withMid]), index: best.index + 1, z, extra: new Set(withMid.keys()) };
      selected = null;
    }
    update();
    return true;
  }, true);
  view.element.addEventListener('mousemove', (e) => {
    if (id == null) return;
    cursor = local(e);
    if (e.buttons === 0) drape();
    render();
  });
  view.element.addEventListener('mouseleave', () => { cursor = null; render(); });
  addEventListener('keydown', (e) => {
    if (id == null || (e.target as HTMLElement | null)?.closest?.('input, textarea, select')) return;
    const action = editKey({ key: e.key, ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, repeat: e.repeat }, { busy: !!(grab || moving), selected, canUndo: undo.length > 0, canRedo: redo.length > 0 });
    if (!action) return;
    if (action === 'cancel') { grab = null; moving = null; update(); }
    else if (action === 'stop') stop();
    else if (action === 'delete' && selected != null) {
      grab = null; // a corner just clicked is grabbed: Delete removes it instead of placing it
      const before = all();
      const after = deleteCorner(before, id, selected);
      if (!after) { toast(t('area.minCorners'), 'error'); update(); }
      else void commit(before, after);
    } else if (action === 'undo') void step(undo, redo, true);
    else if (action === 'redo') void step(redo, undo, false);
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  function edit(areaId: number) {
    id = areaId;
    grab = null; moving = null; selected = null;
    undo.length = 0; redo.length = 0;
    drape(true);
    update();
  }
  function stop() {
    if (id == null) return;
    id = null;
    grab = null; moving = null; selected = null; cursor = null;
    update();
  }
  /** The area was deleted meanwhile: stop. */
  function refresh() {
    if (id == null) return;
    if (!current()) { stop(); return; }
    // Another master changed an outline meanwhile: a move in progress started from the old ones, so it is dropped.
    if (grab) {
      const now = all();
      const stale = [...grab.base].some(([k, poly]) => {
        const q = now.get(k);
        return !grab!.extra.has(k) && JSON.stringify(q) !== JSON.stringify(poly);
      }) || [...grab.extra].some((k) => !now.has(k));
      if (stale) grab = null;
    }
    update();
  }

  update();
  return {
    edit,
    stop,
    refresh,
    get on() { return id != null; },
    onChange(fn: () => void) { listeners.push(fn); },
  };
}
