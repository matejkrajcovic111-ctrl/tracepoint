// Volume (VOL) and Area (AA): temporary measurements over the scans shown. The outline's corners come from the CAD
// command (with snaps); the server counts the points under it (server/lib/volume.js). The result sits in a box at
// the top left of the 3D view, the counted cells are coloured in the view (volume: green above the base, red below;
// area: blue over the scanned ground). Esc or × removes both. Nothing is saved; others see nothing.
import {
  BufferGeometry, DoubleSide, Float32BufferAttribute, Group, LineBasicMaterial, LineLoop, Mesh, MeshBasicMaterial, ShapeUtils, Vector2,
} from 'three';
import { api, type QuantityResult } from './api';
import { h } from './dom';
import { t } from './i18n';
import { perimeter2d, planArea } from './cad/outline';
import type { PointView } from './viewer/pointview';

type V3 = [number, number, number];
type Kind = 'volume' | 'planarea';

const ABOVE = [0.16, 0.85, 0.45], BELOW = [1, 0.25, 0.35], AREA = [0.2, 0.55, 1];

/** 1 234.56 (thousands spaced like the rest of the app). */
export function fmtNum(v: number, digits: number): string {
  const [i, d] = Math.abs(v).toFixed(digits).split('.');
  return `${v < 0 ? '−' : ''}${i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}${d ? `.${d}` : ''}`;
}
const m3 = (v: number) => `${fmtNum(v, v < 100 ? 2 : 1)} m³`;

function decode(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export class Quantity {
  private readonly group = new Group();
  private readonly box: HTMLElement;
  private density = '';
  /** Bumped by every new calculation and by clear(): a late answer for an older one is dropped. */
  private seq = 0;

  constructor(private readonly view: PointView, private readonly projectId: number) {
    view.cut.add(this.group);
    this.box = h('div', { class: 'qty-result', hidden: true });
    view.element.append(this.box);
    // Back to the 3D view: the density field lets go of the keyboard (Enter and Esc belong to the drawing again).
    view.element.addEventListener('pointerdown', (e) => {
      if (this.box.contains(document.activeElement) && !this.box.contains(e.target as Node)) (document.activeElement as HTMLElement).blur();
    }, true);
    window.addEventListener('keydown', (e) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (e.key === 'Escape' && !typing && !this.box.hidden && !this.view.element.classList.contains('drawing')) this.clear();
    });
  }

  get shown() { return !this.box.hidden; }

  clear() {
    this.seq++;
    this.box.hidden = true;
    this.box.replaceChildren();
    for (const o of [...this.group.children]) {
      this.group.remove(o);
      const m = o as Mesh;
      m.geometry?.dispose();
      (m.material as MeshBasicMaterial | undefined)?.dispose();
    }
    this.view.invalidate();
  }

  async run(kind: Kind, outline: V3[]) {
    this.clear();
    const seq = this.seq;
    this.drawOutline(outline, kind === 'volume' ? 0xffd34d : 0x4d9bff);
    this.box.hidden = false;
    this.box.replaceChildren(this.closeBtn(), h('div', { class: 'qty-sub' }, t('qty.busy')));
    const hidden = this.view.displaySettings().hiddenClasses;
    const classes = hidden.length ? Array.from({ length: 32 }, (_, c) => c).filter((c) => !hidden.includes(c)) : null;
    let r: QuantityResult | null = null, error = '';
    const scanIds = this.view.visibleScanIds();
    if (scanIds.length) {
      try { r = await api.quantity(this.projectId, { outline, scanIds, classes }); } catch (e) { error = (e as Error).message; }
    }
    if (seq !== this.seq) return;
    if (r?.points && r.highlight && r.plane) this.drawCells(kind, r);
    else if (kind === 'planarea') this.drawFill(outline);
    if (kind === 'volume') this.showVolume(r, error); else this.showArea(outline, r, error);
    this.view.invalidate();
  }

  private closeBtn() {
    return h('button', { class: 'qty-close', type: 'button', title: t('qty.close'), onclick: () => this.clear() }, '×');
  }

  private line(label: string, value: string, extra = '', chip?: number[]) {
    return h('div', { class: 'qty-line' },
      h('span', { class: 'qty-label' }, ...(chip ? [h('span', { class: 'qty-chip', style: `background:rgb(${chip.map((c) => Math.round(c * 255)).join(',')})` }), ' '] : []), label),
      h('span', { class: 'qty-value mono' }, value), h('span', { class: 'qty-extra' }, extra));
  }

  private note(r: QuantityResult, key: 'qty.note' | 'qty.areaNote') {
    const empty = (r.emptyShare ?? 0) > 0.05 ? t('qty.empty').replace('{p}', fmtNum((r.emptyShare ?? 0) * 100, 0)) : '';
    return h('div', { class: 'qty-note' }, t(key).replace('{cell}', fmtNum((r.cell ?? 0) * 100, 0)).replace('{n}', fmtNum(r.points, 0)) + empty);
  }

  private showVolume(r: QuantityResult | null, error: string) {
    if (!r?.points) {
      this.box.replaceChildren(this.closeBtn(), h('div', { class: 'qty-sub' }, error ? `${t('qty.failed')}: ${error}` : t('qty.noScan').split(':')[0] + '.'));
      return;
    }
    const above = r.above ?? 0, below = r.below ?? 0, hole = below > above;
    const main = hole ? below : above;
    const net = above - below;
    const mass = h('span', { class: 'qty-mass' });
    const parts: [HTMLElement, number, string][] = [];
    const la = this.line(t('qty.above'), m3(above), '', ABOVE), lb = this.line(t('qty.below'), m3(below), '', BELOW);
    const ln = this.line(t('qty.net'), (net < 0 ? '−' : '') + m3(Math.abs(net)));
    parts.push([la.lastElementChild as HTMLElement, above, `${t('qty.maxH')} ${fmtNum(r.maxHeight ?? 0, 2)} m`],
      [lb.lastElementChild as HTMLElement, below, `${t('qty.maxD')} ${fmtNum(r.maxDepth ?? 0, 2)} m`], [ln.lastElementChild as HTMLElement, net, '']);
    const input = h('input', { type: 'text', inputmode: 'decimal', placeholder: t('qty.densityHint'), value: this.density }) as HTMLInputElement;
    const showMass = () => {
      this.density = input.value;
      const d = Number(input.value.replace(',', '.'));
      const ok = d > 0 && Number.isFinite(d);
      mass.textContent = ok ? ` → ${fmtNum(main * d, 1)} t` : '';
      for (const [el, v, extra] of parts) el.textContent = [ok ? `${fmtNum(v * d, 1)} t` : '', extra].filter(Boolean).join(' · ');
    };
    input.addEventListener('input', showMass);
    input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // typing stays out of the command line
      if (e.key === 'Enter') input.blur();
      if (e.key === 'Escape') this.clear();
    });
    this.box.replaceChildren(this.closeBtn(),
      h('div', { class: 'qty-main' }, `${t(hole ? 'qty.hole' : 'qty.volume')}: ${m3(main)}`),
      ...(hole ? [h('div', { class: 'qty-sub' }, t('qty.holeSub'))] : []),
      h('div', { class: 'qty-table' }, la, lb, ln, this.line(t('qty.area'), `${fmtNum(r.area ?? 0, 1)} m²`)),
      h('label', { class: 'qty-row' }, `${t('qty.density')}: `, input, mass),
      this.note(r, 'qty.note'));
    showMass();
  }

  private showArea(outline: V3[], r: QuantityResult | null, error: string) {
    const plan = planArea(outline);
    this.box.replaceChildren(this.closeBtn(),
      h('div', { class: 'qty-main' }, `${t('qty.areaTitle')}: ${fmtNum(plan, plan < 100 ? 2 : 1)} m²`),
      h('div', { class: 'qty-table' },
        this.line(t('qty.planArea'), `${fmtNum(plan, 2)} m²`, '', AREA),
        ...(r?.points && r.surface != null ? [this.line(t('qty.surface'), `${fmtNum(r.surface, 2)} m²`)] : []),
        this.line(t('qty.perimeter'), `${fmtNum(perimeter2d(outline), 2)} m`)),
      r?.points ? this.note(r, 'qty.areaNote') : h('div', { class: 'qty-note' }, error ? `${t('qty.failed')}: ${error}` : t('qty.noScan')));
  }

  private drawOutline(outline: V3[], color: number) {
    const pos = outline.flatMap((p) => this.view.toScene(p).toArray());
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    const line = new LineLoop(g, new LineBasicMaterial({ color, depthTest: false, transparent: true }));
    line.renderOrder = 3;
    this.group.add(line);
  }

  /** The counted cells at their mean height: volume green above / red below the base, area blue. */
  private drawCells(kind: Kind, r: QuantityResult) {
    const hl = r.highlight!, pl = r.plane!;
    const bytes = decode(hl.h);
    const heights = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
    const mask = decode(hl.mask);
    const o = this.view.toScene([hl.minX, hl.minY, 0]);
    const pos: number[] = [], col: number[] = [];
    const half = hl.cell / 2;
    for (let iy = 0; iy < hl.ny; iy++) for (let ix = 0; ix < hl.nx; ix++) {
      const i = iy * hl.nx + ix;
      if (!((mask[i >> 3] >> (i & 7)) & 1)) continue;
      // Volume: the ground at the base (within 1 cm) stays uncoloured, so the pile and the hole stand out.
      if (kind === 'volume' && Math.abs(heights[i]) < 0.01) continue;
      const x = hl.minX + (ix + 0.5) * hl.cell, y = hl.minY + (iy + 0.5) * hl.cell;
      const z = pl.cz + pl.a * (x - pl.cx) + pl.b * (y - pl.cy) + heights[i];
      const sx = o.x + (ix + 0.5) * hl.cell, sy = o.y + (iy + 0.5) * hl.cell, sz = z + o.z;
      const c = kind === 'planarea' ? AREA : heights[i] >= 0 ? ABOVE : BELOW;
      pos.push(sx - half, sy - half, sz, sx + half, sy - half, sz, sx + half, sy + half, sz,
        sx - half, sy - half, sz, sx + half, sy + half, sz, sx - half, sy + half, sz);
      for (let k = 0; k < 6; k++) col.push(c[0], c[1], c[2]);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new Float32BufferAttribute(col, 3));
    const mesh = new Mesh(g, new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.5, depthTest: false, depthWrite: false, side: DoubleSide }));
    mesh.renderOrder = 2;
    this.group.add(mesh);
  }

  /** No scan under it: the outline filled flat through its corners. */
  private drawFill(outline: V3[]) {
    const sc = outline.map((p) => this.view.toScene(p));
    const tris = ShapeUtils.triangulateShape(sc.map((p) => new Vector2(p.x, p.y)), []);
    const pos = tris.flat().flatMap((i) => sc[i].toArray());
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    const mesh = new Mesh(g, new MeshBasicMaterial({ color: 0x3388ff, transparent: true, opacity: 0.4, depthTest: false, depthWrite: false, side: DoubleSide }));
    mesh.renderOrder = 2;
    this.group.add(mesh);
  }
}
