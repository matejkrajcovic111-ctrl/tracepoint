// Noise cleaning of a whole project (masters, start page → right click on a project): a preview that sweeps every scan
// and tells (and shows on a map) what each strength would remove, the cleaning with its progress, stop, undo, and
// cleaning new uploads automatically.
import { api, NOISE_LEVELS, type NoiseLevel, type NoiseScan, type NoiseState, type Project } from './api';
import { fmtInt, h, modal, toast } from './dom';
import { t, type Key } from './i18n';

const levelName = (l: NoiseLevel) => t(`noise.${l}` as Key);
const pct = (n: number, total: number) => (total ? (100 * n / total).toLocaleString(undefined, { maximumFractionDigits: 3 }) : '0');

/** One scan's line: cleaned (strength, when), not cleaned, waiting, or the step it is at. */
export function noiseScanText(s: NoiseScan): string {
  if (s.state?.phase === 'waiting') return t('noise.waiting');
  if (s.state?.phase === 'filtering') return `${t('noise.filtering')} ${s.state.percent} %`;
  if (s.state?.phase === 'converting') return `${t('noise.converting')} ${s.state.percent} %`;
  if (s.previewState?.phase === 'sweeping') return `${t('noise.sweeping')} ${s.previewState.percent} %`;
  if (s.status !== 'ready') return t('noise.notReady');
  if (!s.denoisedAt) return t('noise.notCleaned');
  return `${t('noise.cleaned')} · ${levelName(s.denoiseLevel ?? 'mild')} · ${new Date(s.denoisedAt).toLocaleString()}`;
}

const bar = (percent: number, text: string) => h('div', { class: 'noise-progress' },
  h('div', { class: 'progress' }, h('div', { class: 'progress-fill', style: `width:${percent}%` })),
  h('div', { class: 'dim' }, text));
const doneText = (r: { percent: number; done: number; total: number }) =>
  `${r.percent} % · ${t('noise.scansDone').replace('{done}', String(r.done)).replace('{total}', String(r.total))}`;

export function openNoiseDialog(p: Project, onChange: () => void) {
  let level: NoiseLevel = p.noise?.auto ?? 'mild';
  let scope: 'new' | 'all' | 'chosen' = 'new';
  const chosen = new Set<number>();
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let s: NoiseState | null = null;
  const body = h('div', { class: 'noise-dialog' });
  const err = h('div', { class: 'error-text' });
  const go = h('button', { class: 'btn primary' }, t('noise.start')) as HTMLButtonElement;
  const stop = h('button', { class: 'btn danger' }, t('noise.stop')) as HTMLButtonElement;
  const undo = h('button', { class: 'btn' }, t('noise.undo')) as HTMLButtonElement;
  const fail = (e: unknown) => { err.textContent = (e as Error).message; };

  const radios = <T extends string>(name: string, items: [T, string][], value: T, set: (v: T) => void, disabled: boolean) =>
    h('div', { class: 'noise-levels' }, ...items.map(([v, label]) => {
      const r = h('input', { type: 'radio', name, value: v, checked: v === value, disabled }) as HTMLInputElement;
      r.addEventListener('change', () => { set(v); void draw(); });
      return h('label', { class: 'check noise-level' }, r, h('span', {}, label));
    }));

  /** The preview part: start it, its progress, or what it found (numbers per strength and the map). */
  const previewPart = (st: NoiseState) => {
    const pv = st.preview;
    if (pv.running) return h('div', { class: 'noise-preview' }, h('h3', {}, t('noise.preview')), bar(pv.running.percent, `${t('noise.sweepingAll')} ${doneText(pv.running)}`));
    if (!pv.done) {
      const start = h('button', { class: 'btn', type: 'button' }, t('noise.previewStart')) as HTMLButtonElement;
      start.disabled = !!st.running;
      start.addEventListener('click', async () => {
        try { await api.previewNoise(p.id); onChange(); await draw(); } catch (e) { fail(e); }
      });
      return h('div', { class: 'noise-preview' }, h('h3', {}, t('noise.preview')), start);
    }
    const again = h('button', { class: 'btn ghost sm', type: 'button' }, t('noise.previewAgain')) as HTMLButtonElement;
    again.disabled = !!st.running;
    again.addEventListener('click', async () => { try { await api.previewNoise(p.id, true); await draw(); } catch (e) { fail(e); } });
    const v = st.scans.map((x) => `${x.id}:${x.preview?.total ?? ''}:${x.preview?.removed[level] ?? ''}`).join(',');
    const img = h('img', { class: 'noise-map', alt: '', src: api.noisePreviewUrl(p.id, level, v) }) as HTMLImageElement;
    const wait = h('div', { class: 'dim noise-map-wait' }, t('noise.mapLoading'));
    img.addEventListener('load', () => wait.remove());
    img.addEventListener('error', () => { wait.textContent = t('noise.mapFailed'); });
    return h('div', { class: 'noise-preview' },
      h('div', { class: 'noise-preview-head' }, h('h3', {}, t('noise.preview')), again),
      h('table', { class: 'noise-counts' }, h('tbody', {}, ...NOISE_LEVELS.map((l) => h('tr', { class: l === level ? 'on' : '' },
        h('td', {}, levelName(l)),
        h('td', { class: 'num' }, `${fmtInt(pv.removed[l])} ${t('noise.points')}`),
        h('td', { class: 'num dim' }, `${pct(pv.removed[l], pv.total)} %`))))),
      h('p', { class: 'dim', style: 'font-size:12px' }, t('noise.mapText').replace('{level}', levelName(level)).replace('{total}', fmtInt(pv.total))),
      h('div', { class: 'noise-map-box' }, img, wait));
  };

  /** A scan's tick when choosing the scans by hand. */
  const pick = (x: NoiseScan) => {
    const c = h('input', { type: 'checkbox', checked: chosen.has(x.id), disabled: x.status !== 'ready' }) as HTMLInputElement;
    c.addEventListener('change', () => { if (c.checked) chosen.add(x.id); else chosen.delete(x.id); go.disabled = !chosen.size; });
    return c;
  };

  const draw = async () => {
    try { s = await api.projectNoise(p.id); } catch (e) { fail(e); return; }
    if (closed) return;
    const st = s;
    const running = st.running;
    const busy = !!running || !!st.preview.running;
    if (!st.notCleaned && scope === 'new') scope = 'all';
    const auto = h('input', { type: 'checkbox', checked: !!st.auto }) as HTMLInputElement;
    auto.addEventListener('change', async () => {
      try { await api.setAutoNoise(p.id, auto.checked ? level : null); onChange(); await draw(); } catch (e) { fail(e); }
    });
    body.replaceChildren(
      h('p', {}, t('noise.text')),
      h('p', { class: st.notCleaned ? 'noise-due' : 'dim' },
        st.notCleaned ? t('noise.due').replace('{n}', String(st.notCleaned)) : t('noise.allClean')),
      running ? bar(running.percent, doneText(running)) : '',
      previewPart(st),
      h('div', { class: 'noise-scans' }, ...st.scans.map((x) => h(scope === 'chosen' ? 'label' : 'div', { class: scope === 'chosen' ? 'check noise-scan' : 'noise-scan' },
        scope === 'chosen' ? pick(x) : '',
        h('span', { class: 'name' }, x.name),
        x.preview ? h('span', { class: 'faint' }, `${fmtInt(x.preview.removed[level])} (${pct(x.preview.removed[level], x.preview.total)} %)`) : '',
        h('span', { class: x.denoisedAt || x.state ? 'dim' : 'noise-due' }, noiseScanText(x))))),
      h('div', { class: 'field' }, h('span', {}, t('noise.strength')),
        radios('noise-level', NOISE_LEVELS.map((l) => [l, `${levelName(l)}${st.preview.done ? ` (${fmtInt(st.preview.removed[l])})` : ''} – ${t(`noise.${l}Hint` as Key)}`]), level,
          (v) => { level = v; if (st.auto && st.auto !== v) void api.setAutoNoise(p.id, v).then(onChange).catch(fail); }, !!running)),
      h('div', { class: 'field' }, h('span', {}, t('noise.which')),
        radios('noise-scope', [['new', t('noise.scopeNew').replace('{n}', String(st.notCleaned))], ['all', t('noise.scopeAll')], ['chosen', t('noise.scopeChosen')]], scope, (v) => { scope = v; }, !!running)),
      h('label', { class: 'check' }, auto, h('span', {}, st.auto
        ? t('noise.autoOn').replace('{level}', levelName(st.auto)) : t('noise.auto').replace('{level}', levelName(level)))),
      h('p', { class: 'warn-line' }, t('noise.note')), err);
    go.disabled = busy || (scope === 'new' && !st.notCleaned) || (scope === 'chosen' && !chosen.size);
    stop.hidden = !busy;
    undo.hidden = busy || !st.scans.some((x) => x.canUndo);
    if (timer) clearTimeout(timer);
    // Live while a cleaning or a preview runs.
    if (busy) timer = setTimeout(() => void draw(), 1500);
  };

  go.addEventListener('click', async () => {
    err.textContent = '';
    try {
      await api.denoiseProject(p.id, level, scope, scope === 'chosen' ? [...chosen] : undefined);
      toast(t('noise.started'), 'ok');
      onChange();
      await draw();
    } catch (e) { fail(e); }
  });
  stop.addEventListener('click', async () => {
    err.textContent = '';
    try {
      const r = await api.stopNoise(p.id);
      toast(r.finishing ? t('noise.stoppedFinishing') : t('noise.stopped'), 'ok');
      onChange();
      await draw();
    } catch (e) { fail(e); }
  });
  undo.addEventListener('click', () => {
    const n = s?.scans.filter((x) => x.canUndo).length ?? 0;
    const c = modal({
      title: t('noise.undo'),
      body: h('p', {}, t('noise.undoText').replace('{n}', String(n))),
      actions: [h('button', { class: 'btn', onclick: () => c.close() }, t('common.cancel')),
        h('button', { class: 'btn primary', onclick: async () => {
          try {
            const r = await api.undoNoise(p.id);
            c.close();
            toast(t('noise.undone').replace('{n}', String(r.undone.length)) + (r.skipped.length ? ` ${t('noise.undoSkipped').replace('{names}', r.skipped.map((x) => x.name).join(', '))}` : ''), 'ok');
            onChange();
            await draw();
          } catch (e) { c.close(); fail(e); }
        } }, t('noise.undo'))],
    });
  });
  const d = modal({
    title: `${t('noise.title')} · ${p.name}`, body, wide: true,
    actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.close')), undo, stop, go],
    onClose: () => { closed = true; if (timer) clearTimeout(timer); },
  });
  void draw();
}
