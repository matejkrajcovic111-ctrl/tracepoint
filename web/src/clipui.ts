// The clipping box button in the top-right corner of the 3D view: show / hide the box (the cut stays); it only
// hides parts of the cloud. The permanent cleaning (keep or remove the points inside the box) is in the master's
// Point cloud menu (instant, see deletionsui.ts).
import { Box as BoxIcon } from 'lucide';
import type { Project, Scan } from './api';
import type { CleanBody } from './deletionsui';
import { h, icon, toast } from './dom';
import { t } from './i18n';
import { boxTouchesExtent } from './viewer/boxmath';
import type { ClipBoxTool } from './viewer/clipbox';
import type { PointView } from './viewer/pointview';

export function clipOverlay(tool: ClipBoxTool, view: PointView, _project: Project, scans: () => Map<number, Scan>, add: (b: CleanBody) => Promise<boolean>) {
  const button = h('button', { class: 'vp-btn', type: 'button', title: `${t('clip.button')}\n${t('clip.hint')}`, 'aria-pressed': 'false', onclick: () => tool.toggle() },
    icon(BoxIcon, 18));
  const update = () => {
    const b = tool.box;
    button.classList.toggle('on', !!b);
    button.classList.toggle('dim', !!b && !tool.shown);
    button.setAttribute('aria-pressed', String(!!b && tool.shown));
  };
  tool.onChange(update);
  update();

  /** Keep or remove the points inside the box (master, Point cloud menu): instant, applied to the scans later. */
  async function clean(mode: 'keep' | 'remove') {
    const box = tool.box;
    if (!box) { toast(t('clip.needBox'), 'error'); return; }
    const all = scans();
    const affected = view.loadedScans().filter((s) => s.visible && all.get(s.scanId)?.status === 'ready' && boxTouchesExtent(box, s.min, s.max));
    if (!affected.length) { toast(t('clip.noScans'), 'error'); return; }
    if (await add({ scanIds: affected.map((s) => s.scanId), mode, box: { center: box.center, size: box.size, yaw: box.yaw } })) tool.off();
  }

  return { element: h('div', { class: 'vp-tools' }, button), clean };
}
