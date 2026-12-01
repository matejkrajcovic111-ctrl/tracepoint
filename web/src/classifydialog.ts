// Classifying the scans of a project (masters, start page → right-click a project → Classify…): the method (for now
// the ground, found automatically), which scans, and the progress per scan.
import { api, type ClassifyScan, type Project } from './api';
import { fmtInt, h, modal, toast } from './dom';
import { getLang, t } from './i18n';
import { localizeServerMessage } from './servermsg';

export function scanClassifyText(s: ClassifyScan): string {
  if (s.state?.phase === 'waiting') return t('classify.waiting');
  if (s.state?.phase === 'classifying') return `${t('classify.running')} ${s.state.percent} %`;
  if (s.state?.phase === 'converting') return `${t('noise.converting')} ${s.state.percent} %`;
  if (s.status !== 'ready') return t('noise.notReady');
  if (!s.classifiedAt) return t('classify.not');
  return `${t(s.classifyMethod === 'ai' ? 'classify.doneAi' : 'classify.done')} · ${new Date(s.classifiedAt).toLocaleString()}`;
}

export function openClassifyDialog(p: Project, onChange: () => void) {
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let scope: 'all' | 'chosen' = 'all';
  let method: 'ground' | 'ai' = 'ground';
  const chosen = new Set<number>();
  const body = h('div', { class: 'noise-dialog' });
  const err = h('div', { class: 'error-text' });
  const go = h('button', { class: 'btn primary' }, t('classify.start')) as HTMLButtonElement;
  const stop = h('button', { class: 'btn danger', style: 'display:none' }, t('classify.stop')) as HTMLButtonElement;

  const draw = async () => {
    let st;
    try { st = await api.projectClassify(p.id); } catch (e) { err.textContent = (e as Error).message; return; }
    if (closed) return;
    const busy = st.scans.some((x) => x.state);
    const scopeRadio = (v: 'all' | 'chosen', label: string) => {
      const r = h('input', { type: 'radio', name: 'classify-scope', checked: scope === v }) as HTMLInputElement;
      r.addEventListener('change', () => { scope = v; void draw(); });
      return h('label', { class: 'check noise-level' }, r, h('span', {}, label));
    };
    if (method === 'ai' && !st.service.ok) method = 'ground';
    const methodRadio = (v: 'ground' | 'ai', label: string, enabled: boolean) => {
      const r = h('input', { type: 'radio', name: 'classify-method', checked: method === v, disabled: !enabled }) as HTMLInputElement;
      r.addEventListener('change', () => { method = v; void draw(); });
      return h('label', { class: 'check noise-level' }, r, h('span', {}, label));
    };
    const pick = (id: number, ready: boolean) => {
      const c = h('input', { type: 'checkbox', checked: chosen.has(id), disabled: !ready }) as HTMLInputElement;
      c.addEventListener('change', () => { if (c.checked) chosen.add(id); else chosen.delete(id); go.disabled = !chosen.size; });
      return c;
    };
    body.replaceChildren(
      h('p', {}, t('classify.text')),
      h('div', { class: 'field' }, h('span', {}, t('classify.method')),
        h('div', { class: 'noise-levels' }, methodRadio('ground', t('classify.ground'), true), methodRadio('ai', t('classify.ai'), st.service.ok))),
      h('p', { class: st.service.ok ? 'dim' : 'faint', style: 'font-size:12px' }, st.service.ok
        ? t('classify.aiOn').replace('{gpu}', st.service.gpu ?? '?')
        : `${t('classify.aiOff')} ${localizeServerMessage(st.service.error, getLang())}`),
      h('div', { class: 'field' }, h('span', {}, t('noise.which')),
        h('div', { class: 'noise-levels' }, scopeRadio('all', t('classify.all')), scopeRadio('chosen', t('noise.scopeChosen')))),
      h('div', { class: 'noise-scans' }, ...st.scans.map((x) => h(scope === 'chosen' ? 'label' : 'div', { class: scope === 'chosen' ? 'check noise-scan' : 'noise-scan' },
        scope === 'chosen' ? pick(x.id, x.status === 'ready') : '',
        h('span', { class: 'name' }, x.name),
        h('span', { class: 'faint' }, `${fmtInt(x.pointCount ?? 0)} ${t('noise.points')}`),
        h('span', { class: x.classifiedAt || x.state ? 'dim' : 'noise-due' }, scanClassifyText(x))))),
      h('p', { class: 'warn-line' }, t('classify.note')), err);
    go.disabled = scope === 'chosen' && !chosen.size;
    // Scans waiting their turn can be dropped; the one in progress finishes.
    stop.style.display = st.scans.some((x) => x.state?.phase === 'waiting') ? '' : 'none';
    if (timer) clearTimeout(timer);
    // Live while it runs; every few seconds otherwise, so starting the service shows up.
    timer = setTimeout(() => void draw(), busy ? 1500 : 5000);
  };

  stop.addEventListener('click', async () => {
    err.textContent = '';
    try {
      const r = await api.stopClassify(p.id);
      toast(t('classify.stopped').replace('{n}', String(r.dropped)), 'ok');
      onChange();
      await draw();
    } catch (e) { err.textContent = (e as Error).message; }
  });

  go.addEventListener('click', async () => {
    err.textContent = '';
    try {
      const r = await api.classifyProject(p.id, method, scope, scope === 'chosen' ? [...chosen] : undefined);
      toast(t('classify.started').replace('{n}', String(r.scanIds.length)), 'ok');
      onChange();
      await draw();
    } catch (e) { err.textContent = (e as Error).message; }
  });
  const d = modal({
    title: `${t('classify.title')} · ${p.name}`, body, wide: true,
    actions: [stop, h('button', { class: 'btn', onclick: () => d.close() }, t('common.close')), go],
    onClose: () => { closed = true; if (timer) clearTimeout(timer); },
  });
  void draw();
}
