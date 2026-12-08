// Contours (VRS): the server traces them over the visible scans under the outline; they are added to the drawing
// as polylines at their height on VRSTEVNICE / VRSTEVNICE_HLAVNE (every 5th), all in one change (one Ctrl+Z).
import { api } from './api';
import type { CadModel } from './cad/model';
import { contourLayerChoice, isIndex } from './cad/contourlayers';
import { t } from './i18n';
import type { PointView } from './viewer/pointview';

type V3 = [number, number, number];

export async function addContours(o: { view: PointView; model: CadModel; projectId: number; outline: V3[]; interval: number; say: (s: string) => void }) {
  o.say(t('contour.busy'));
  const hidden = o.view.displaySettings().hiddenClasses;
  const classes = hidden.length ? Array.from({ length: 32 }, (_, c) => c).filter((c) => !hidden.includes(c)) : null;
  const scanIds = o.view.visibleScanIds();
  const r = scanIds.length ? await api.contours(o.projectId, { outline: o.outline, scanIds, classes, interval: o.interval }) : { lines: [] };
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
