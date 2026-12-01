// Scan photos in the 3D view. The places the scanner took photos are balls along its path (about every 3 m; they
// can be switched off; the one under the mouse lights up). Click one (or View → Photo here, Ctrl+I, for the spot
// under the mouse) to stand there: its photos are drawn all round you, see-through over the cloud and under the
// drawing. Drag to look around, the wheel zooms, a click on the picture walks to the spot nearest that point, ← →
// walk along the path, Esc goes back. A bar over the view: the same, plus how see-through the photos are.
import { X } from 'lucide';
import { api } from './api';
import { h, iconButton, toast } from './dom';
import { t } from './i18n';
import { nearestCapture, nearestStation, stationsOf, stepStation, thinStations, type ScanPhotos, type Station } from './viewer/photocam';
import type { SpotPhoto } from './viewer/photosphere';
import type { PointView } from './viewer/pointview';

const OPACITY_KEY = 'tp.photoOpacity';
const SPOTS_KEY = 'tp.photoSpots';
/** Balls about this far apart; ← → walk about as far. */
const SPACING = 3;
/** Ctrl+I: the nearest spot within this many metres of the point. */
const PHOTO_HERE_MAX = 30;
/** A click on the picture walks to the spot nearest the point clicked, if one is this close to it. */
const CLICK_WALK_MAX = 15;

function stored(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
function store(key: string, v: string) { try { localStorage.setItem(key, v); } catch { /* private window */ } }

export function createPhotoController(view: PointView, projectId: number, host: HTMLElement) {
  let scans: ScanPhotos[] = [];
  let stations: Station[] = [];
  let loading: Promise<void> | null = null;
  let current: Station | null = null;
  let opacity = (() => { const v = Number(stored(OPACITY_KEY)); return v >= 0.1 && v <= 1 ? v : 0.6; })();
  let spotsOn = stored(SPOTS_KEY) !== '0';
  const spotListeners = new Set<() => void>();
  view.setPhotoOpacity(opacity);

  const load = () => (loading = api.projectPhotos(projectId).then((r) => { scans = r.scans; }, () => { scans = []; }).then(() => {
    stations = stationsOf(scans);
    view.setMarkers(thinStations(stations, SPACING), (s) => void enter(s, null));
    view.setMarkersVisible(spotsOn);
    for (const fn of spotListeners) fn();
  }));
  void load();
  addEventListener('tp-photos-changed', () => void load());

  const range = h('input', { type: 'range', min: '0.1', max: '1', step: '0.05', value: String(opacity), title: t('photos.opacity') }) as HTMLInputElement;
  range.addEventListener('input', () => {
    opacity = Number(range.value);
    view.setPhotoOpacity(opacity);
    store(OPACITY_KEY, String(opacity));
  });
  const bar = h('div', { class: 'photo-bar', hidden: true },
    h('label', { class: 'photo-bar-opacity' }, t('photos.opacity'), range),
    iconButton(X, `${t('photos.back')} (Esc)`, () => view.closePhoto(true)));
  host.append(bar);
  view.onPhotoChange((shown) => { bar.hidden = !shown; if (!shown) current = null; });

  /** Stand at a spot; look: yaw / pitch, or null to keep looking the same way. */
  const spotPhotos = (st: Station): SpotPhoto[] => {
    const s = scans.find((x) => x.scanId === st.scanId);
    return s ? st.photos.flatMap((p) => (s.cameras[p.cam] ? [{ url: `/data/photos/${st.scanId}/${p.name}`, photo: p, cam: s.cameras[p.cam] }] : [])) : [];
  };

  /** The spot about SPACING metres on along the scanner's path (-1 back, +1 on). */
  const along = (from: Station, dir: 1 | -1): Station | null => {
    let n: Station | null = from;
    while ((n = stepStation(stations, n, dir))) {
      if (Math.hypot(n.p[0] - from.p[0], n.p[1] - from.p[1], n.p[2] - from.p[2]) >= SPACING - 0.5) return n;
    }
    return null;
  };

  /** Fetch the photos of the spots either side, so walking on shows them at once. */
  const preload = (st: Station) => {
    for (const n of [along(st, 1), along(st, -1)]) {
      if (n) for (const sp of spotPhotos(n)) { const img = new Image(); img.src = sp.url; }
    }
  };

  async function enter(st: Station, look: { yaw: number; pitch: number } | null) {
    const photos = spotPhotos(st);
    if (!photos.length) return;
    try {
      await view.showPanorama(st.p, photos, look);
      preload(st);
      current = st;
      bar.hidden = false;
    } catch {
      toast(t('photos.loadFailed'), 'error');
      if (!view.photoShown) bar.hidden = true;
    }
  }

  /** The previous / next spot about SPACING metres on along the scanner's path. */
  async function walk(dir: 1 | -1) {
    if (!current) return;
    const n = along(current, dir);
    if (n) await enter(n, null);
  }

  /** Stand at the spot nearest the point under the mouse (or in the middle of the view), facing it. */
  async function showHere(atPointer = true) {
    await loading;
    if (!scans.length) { toast(t('photos.none')); return; }
    const target = view.lookTarget({ atPointer }).position;
    const st = nearestStation(target, stations, PHOTO_HERE_MAX);
    if (!st) { toast(t('photos.noneHere')); return; }
    const d = [target[0] - st.p[0], target[1] - st.p[1], target[2] - st.p[2]];
    await enter(st, { yaw: Math.atan2(-d[0], d[1]), pitch: Math.atan2(d[2], Math.hypot(d[0], d[1])) });
  }

  // A click on the picture: to the spot nearest the point clicked (along the street, like Street View), facing on.
  view.photoClick = (pick) => {
    const st = nearestStation(pick.position, stations, CLICK_WALK_MAX);
    if (st && st !== current) void enter(st, null);
  };

  addEventListener('keydown', (e) => {
    if (!view.photoShown || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    // Esc ends a drawing command first (the drawing tools take it with preventDefault); only an Esc nobody took goes back.
    if (e.key === 'Escape') setTimeout(() => { if (!e.defaultPrevented) view.closePhoto(true); }, 0);
    // The arrows likewise move the clipping box first, when it has the keys.
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const dir = e.key === 'ArrowLeft' ? -1 : 1;
      setTimeout(() => { if (!e.defaultPrevented) void walk(dir); }, 0);
    }
  });

  return {
    showHere,
    get available() { return scans.length > 0; },
    get spotsShown() { return spotsOn; },
    /** Show or hide the balls (remembered in this browser). */
    setSpotsShown(on: boolean) {
      spotsOn = on;
      store(SPOTS_KEY, on ? '1' : '0');
      view.setMarkersVisible(on);
      for (const fn of spotListeners) fn();
    },
    /** The closest place the scanner took a photo (on a street), within 40 m on the map. */
    nearestCapture: (p: [number, number, number]) => nearestCapture(p, scans, 40),
    /** Runs now if loaded, and whenever the photos or the balls switch change. */
    onChange: (fn: () => void) => { spotListeners.add(fn); void loading?.then(fn); },
  };
}
