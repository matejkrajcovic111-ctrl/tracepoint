// Cadastre parcels (C-KN) in the 3D view, for orientation (Display → Parcels): the server's parcels near the project's
// scans, flat at the site's ground level (parcels.ts flatHeight: exact x and y, one height) and drawn over the
// cloud as thin lines, with the parcel numbers where a parcel is big enough on screen. Credit line "© ÚGKK SR" while on.
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { api, type Parcel } from '../api';
import { t } from '../i18n';
import { flatHeight, labelPoint, makeHeight, parcelSegments } from './parcels';
import type { PointView } from './pointview';

type V3 = [number, number, number];
interface Label { p: V3; el: HTMLElement; box: [number, number, number, number] }

// Cyan: stands apart from the drawing's layer colours and from the cloud's usual RGB / height colours.
const COLOR = '#00e5ff';
const MAX_LABELS = 300;
/** A parcel's number shows when the parcel is at least this wide on screen (px). */
const LABEL_MIN_PX = 40;
const POLL_MS = 4000;

export class ParcelLayer {
  private on = false;
  private range: number;
  private parcels: Parcel[] = [];
  private status: 'off' | 'loading' | 'ready' | 'error' = 'ready';
  private error: string | null = null;
  private lines: LineSegments2 | null = null;
  private readonly mat = new LineMaterial({ color: COLOR, linewidth: 1.5, transparent: true, opacity: 0.75, depthTest: false, depthWrite: false });
  private readonly labelHost = document.createElement('div');
  private readonly note = document.createElement('div');
  private labels: Label[] = [];
  private shown: Label[] = [];
  private labelPick = 0;
  private poll = 0;
  private token = 0;
  private groundsDrawn = -1;
  private readonly offFrame: () => void;

  constructor(private readonly view: PointView, private readonly projectId: number) {
    this.labelHost.className = 'parcel-labels';
    this.note.className = 'parcel-note';
    this.note.hidden = true;
    view.element.append(this.labelHost, this.note);
    this.range = view.displaySettings().parcelRange;
    view.onDisplayChanged((d) => {
      if (d.parcelRange !== this.range) { this.range = d.parcelRange; void this.refresh(); }
      this.setOn(d.parcels);
    });
    // A ground surface arrived: lay the lines on it.
    view.onScansChanged(() => { if (this.on && this.view.readyGroundGrids().length !== this.groundsDrawn) this.build(); });
    this.offFrame = view.onFrame(() => this.frame());
    this.setOn(view.displaySettings().parcels);
  }

  setOn(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    this.view.setGroundsWanted(on);
    if (on) void this.refresh();
    else { this.token++; window.clearTimeout(this.poll); this.clear(); }
    this.renderNote();
  }

  /** Fetch the parcels again (a scan was added, deleted or rebuilt). */
  async refresh() {
    if (!this.on) return;
    const token = ++this.token;
    window.clearTimeout(this.poll);
    try {
      const r = await api.getParcels(this.projectId, this.range);
      if (token !== this.token || !this.on) return;
      this.status = r.status === 'off' ? 'off' : r.error && !r.parcels.length ? 'error' : r.status;
      this.error = r.error;
      this.parcels = r.parcels;
      if (r.status === 'loading' || r.error) this.poll = window.setTimeout(() => void this.refresh(), r.error ? 4 * POLL_MS : POLL_MS);
    } catch (e) {
      if (token !== this.token) return;
      this.status = 'error';
      this.error = (e as Error).message;
    }
    this.build();
    this.renderNote();
  }

  private clear() {
    if (this.lines) { this.lines.removeFromParent(); this.lines.geometry.dispose(); this.lines = null; }
    this.labelHost.replaceChildren();
    this.labels = [];
    this.shown = [];
  }

  /** Lay the parcels on the ground surfaces loaded so far and draw them. */
  private build() {
    this.clear();
    if (!this.on || !this.parcels.length) return;
    const o = this.view.origin ?? [0, 0, 0];
    const grids = this.view.readyGroundGrids();
    this.groundsDrawn = grids.length;
    // Flat (owner's choice): one height for all, the site's ground level; straight edges, nothing added on them.
    const z = flatHeight(this.parcels, o, makeHeight(grids, this.view.lowestSceneZ() ?? 0));
    const g = new LineSegmentsGeometry();
    g.setPositions(parcelSegments(this.parcels, o, () => z, Infinity));
    this.lines = new LineSegments2(g, this.mat);
    this.lines.renderOrder = 1;
    this.lines.frustumCulled = false;
    this.view.overlay.add(this.lines);
    const M = this.range;
    const near = this.view.loadedScans().map((s) => ({ min: [s.min[0] - M, s.min[1] - M], max: [s.max[0] + M, s.max[1] + M] }));
    for (const p of this.parcels) {
      if (!p.label) continue;
      const at = labelPoint(p, near);
      const el = document.createElement('div');
      el.className = 'parcel-label';
      el.textContent = p.label;
      el.style.display = 'none';
      const lz = z + o[2];
      this.labels.push({ p: [at[0], at[1], lz], el, box: p.box });
    }
  }

  private renderNote() {
    this.note.hidden = !this.on;
    if (!this.on) return;
    const credit = t('parcels.credit');
    this.note.textContent = this.status === 'off' ? t('parcels.off')
      : this.status === 'error' ? `${t('parcels.error')} ${this.error ?? ''}`.trim()
        : this.status === 'loading' ? `${t('parcels.loading')} · ${credit}` : credit;
    this.note.classList.toggle('error', this.status === 'error' || this.status === 'off');
  }

  private frame() {
    if (!this.lines) return;
    const { width, height } = this.view.viewportSize();
    this.mat.resolution.set(width, height);
    const project = this.view.screenProjector();
    const now = performance.now();
    if (now - this.labelPick > 250) { this.labelPick = now; this.chooseLabels(project, width, height); }
    for (const l of this.shown) {
      const s = project(l.p);
      if (!s || s.x < -60 || s.y < -20 || s.x > width + 60 || s.y > height + 20) { l.el.style.display = 'none'; continue; }
      l.el.style.display = '';
      l.el.style.transform = `translate(calc(${Math.round(s.x)}px - 50%), calc(${Math.round(s.y)}px - 50%))`;
    }
  }

  /** The numbers to show: parcels wide enough on screen, the nearest to the camera first, at most MAX_LABELS. */
  private chooseLabels(project: (p: V3) => { x: number; y: number } | null, width: number, height: number) {
    const o = this.view.origin ?? [0, 0, 0];
    const c = this.view.cameraScenePosition();
    const cam = [c.x + o[0], c.y + o[1], c.z + o[2]];
    const cand: { l: Label; d: number }[] = [];
    for (const l of this.labels) {
      const s = project(l.p);
      if (!s || s.x < 0 || s.y < 0 || s.x > width || s.y > height) continue;
      const a = project([l.box[0], l.box[1], l.p[2]]), b = project([l.box[2], l.box[3], l.p[2]]);
      // A corner behind the camera: the parcel reaches past the view, big enough.
      if (a && b && Math.hypot(a.x - b.x, a.y - b.y) < LABEL_MIN_PX) continue;
      cand.push({ l, d: Math.hypot(l.p[0] - cam[0], l.p[1] - cam[1], l.p[2] - cam[2]) });
    }
    cand.sort((x, y) => x.d - y.d);
    const next = cand.slice(0, MAX_LABELS).map((c) => c.l);
    for (const l of this.shown) if (!next.includes(l)) { l.el.remove(); l.el.style.display = 'none'; }
    for (const l of next) if (!l.el.isConnected) this.labelHost.append(l.el);
    this.shown = next;
  }

  dispose() {
    this.token++;
    window.clearTimeout(this.poll);
    this.offFrame();
    this.clear();
    this.mat.dispose();
    this.labelHost.remove();
    this.note.remove();
  }
}
