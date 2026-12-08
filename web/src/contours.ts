// Contours (VRS): the server traces them over the ground (class 2) of the visible scans under the outline; they are added to the drawing
// as polylines at their height on VRSTEVNICE / VRSTEVNICE_HLAVNE (every 5th), all in one change (one Ctrl+Z).
import { api } from './api';
import type { CadModel } from './cad/model';
import { contourLayerChoice, isIndex } from './cad/contourlayers';
import { t } from './i18n';
import { toast } from './dom';
import type { PointView } from './viewer/pointview';

type V3 = [number, number, number];

export async function addContours(o: { view: PointView; model: CadModel; projectId: number; outline: V3[]; interval: number; say: (s: string) => void }) {
  o.say(t('contour.busy'));
  // Ground points only (the server picks them): the classes shown do not matter, so none are sent.
  const scanIds = o.view.visibleScanIds();
  const r = scanIds.length ? await api.contours(o.projectId, { outline: o.outline, scanIds, classes: null, interval: o.interval }) : { lines: [], noGround: false };
  if (r.noGround) { o.say(t('contour.noGround')); toast(t('contour.noGround'), 'error', 9000); return; }
  if (!r.lines.length) { o.say(t('contour.none')); return; }
  const choice = contourLayerChoice(o.model.layers);
  const layerId = async (c: typeof choice.basic) => {
    if ('use' in c) return c.use;
    const made = await api.createLayer(o.projectId, { ...c.create });
    o.model.upsertLayer(made);
    return made.id;
  };
  const basic = await layerId(choice.basic), index = await layerId(choice.index);
  const create = r.lines.map((l) => {
    const z = l.v[0][2], main = isIndex(z, o.interval);
    return { layerId: main ? index : basic, type: 'polyline' as const, geometry: { v: l.v, closed: l.closed }, props: { contour: z, ...(main ? { index: true } : {}) } };
  });
  await o.model.apply({ create, update: [], delete: [] });
  o.say(t('contour.done').replace('{n}', String(create.length)));
}
