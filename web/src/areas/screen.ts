// The master's work-areas screen (/project/:id/areas): every area with its colour, worker, cloud and objects;
// open one area or the whole project, rebuild a cloud, rename, recolour, reassign or delete. Live.
import { api, type Area, type AreaProgress, type Project, type User } from '../api';
import { fmtBytes, fmtInt, h, modal, toast } from '../dom';
import { fmtDuration } from '../progress';
import { topBar } from '../home';
import { t, type Key } from '../i18n';
import { connectLive } from '../live';

export async function renderAreas(root: HTMLElement, user: User, projectId: number) {
  const project: Project = await api.project(projectId);
  document.title = `${t('area.screen')} · ${project.name} · tracepoint`;
  if (user.role !== 'master') { location.href = `/project/${projectId}`; return; }
  const users = (await api.users()).filter((u) => u.role === 'worker' && u.active !== false);
  let areas: Area[] = [];
  const body = h('tbody');
  const empty = h('p', { class: 'faint' }, t('area.none'));
  root.replaceChildren(h('div', { class: 'home' },
    topBar(user, [h('span', { class: 'crumb' },
      h('a', { href: `/project/${projectId}` }, project.name), ' / ', h('strong', {}, t('area.screen')))]),
    h('main', { class: 'home-main' },
      h('div', { class: 'home-head' }, h('h1', {}, t('area.screen')),
        h('div', { class: 'actions' }, h('a', { class: 'btn primary', href: `/project/${projectId}` }, t('area.wholeProject')))),
      h('table', { class: 'ie-table areas-table' },
        h('thead', {}, h('tr', {}, ...(['area.col.area', 'area.col.worker', 'area.col.cloud', 'area.col.objects', 'area.col.progress'] as Key[]).map((k) => h('th', {}, t(k))), h('th', {}))),
        body),
      empty)));

  const save = async (a: Area, b: Parameters<typeof api.updateArea>[1]) => {
    try { upsert(await api.updateArea(a.id, b)); } catch (e) { toast((e as Error).message, 'error'); render(); }
  };
  /** Live progress of the areas being built (area-log messages), over what the list said. */
  const progress = new Map<number, AreaProgress>();
  const progressView = (p: AreaProgress) => h('div', { class: 'area-progress' },
    h('div', { class: 'area-progress-text' },
      h('strong', {}, `${Math.floor(p.percent)} %`),
      ` · ${t(`area.stage.${p.stage}` as Key)}`,
      p.detail && p.stage === 'cutting' ? h('span', { class: 'faint' }, ` (${p.detail})`) : null,
      p.rate != null ? ` · ${fmtBytes(p.rate)}/s` : '',
      p.eta != null ? ` · ${t('area.left').replace('{}', fmtDuration(p.eta))}` : ''),
    h('div', { class: 'progress thin' }, h('div', { class: 'progress-fill', style: `width:${p.percent.toFixed(1)}%` })));
  const cloud = (a: Area) => {
    const p = a.status === 'building' ? progress.get(a.id) ?? a.progress : null;
    if (p) return progressView(p);
    if (a.status === 'ready') {
      return h('span', {}, `${t('area.status.ready')} · ${fmtInt(a.pointCount)} ${t('area.points')}`,
        a.needsRebuild ? h('span', { class: 'badge warn', style: 'margin-left:6px' }, t('area.needsRebuild')) : null);
    }
    return h('span', { class: a.status === 'failed' ? 'error-text' : 'dim', title: a.error ?? '' },
      t(`area.status.${a.status}` as Key), a.error ? ` – ${a.error}` : '');
  };
  /** Progress of the area: objects by its worker, changes this week, the last change, and 14 days as small bars. */
  const activityView = (a: Area) => {
    const act = a.activity;
    if (!act) return '';
    const max = Math.max(1, ...act.days);
    const day = (i: number) => new Date(Date.now() - (13 - i) * 86_400_000).toLocaleDateString();
    return h('div', { class: 'area-activity' },
      h('div', {}, `${t('area.byWorker').replace('{n}', fmtInt(act.byWorker))} · ${t('area.week').replace('{n}', fmtInt(act.changes7d))}`),
      h('div', { class: act.lastAt && Date.now() - Date.parse(act.lastAt) < 3 * 86_400_000 ? 'dim' : 'noise-due' },
        act.lastAt ? t('area.last').replace('{when}', ago(act.lastAt)).replace('{who}', act.lastBy ?? '?') : t('area.never')),
      h('div', { class: 'area-spark', title: t('area.sparkHint') }, ...act.days.map((n, i) =>
        h('span', { class: n ? '' : 'zero', style: `height:${Math.max(8, (100 * n) / max)}%`, title: `${day(i)}: ${n}` }))));
  };
  const ago = (iso: string) => {
    const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
    if (s < 3600) return t('area.agoMin').replace('{n}', String(Math.max(1, Math.round(s / 60))));
    if (s < 86_400) return t('area.agoH').replace('{n}', String(Math.round(s / 3600)));
    return t('area.agoD').replace('{n}', String(Math.round(s / 86_400)));
  };
  const rowOf = (a: Area) => {
    const color = h('input', { type: 'color', class: 'area-color-input', value: a.color, title: t('area.color') }) as HTMLInputElement;
    color.addEventListener('change', () => void save(a, { color: color.value }));
    const name = h('input', { class: 'input area-name', value: a.name }) as HTMLInputElement;
    name.addEventListener('change', () => { if (name.value.trim() && name.value !== a.name) void save(a, { name: name.value.trim() }); });
    const worker = h('select', { class: 'input' }, h('option', { value: '' }, t('area.noWorker')),
      ...users.map((u) => h('option', { value: String(u.id) }, u.displayName))) as HTMLSelectElement;
    worker.value = a.workerId == null ? '' : String(a.workerId);
    worker.addEventListener('change', () => void save(a, { workerId: worker.value ? Number(worker.value) : null }));
    const busy = a.status === 'queued' || a.status === 'building';
    return h('tr', { 'data-area': String(a.id) },
      h('td', {}, h('div', { class: 'area-cell' }, color, name)),
      h('td', {}, worker),
      h('td', { class: 'area-cloud' }, cloud(a)),
      h('td', { class: 'num' }, fmtInt(a.objectCount)),
      h('td', {}, activityView(a)),
      h('td', { class: 'row-actions' },
        h('a', { class: 'btn primary', href: `/project/${projectId}?area=${a.id}` }, t('area.open')),
        h('button', { class: 'btn', type: 'button', disabled: busy, onclick: async () => {
          try { upsert(await api.rebuildArea(a.id)); } catch (e) { toast((e as Error).message, 'error'); }
        } }, t('area.rebuild')),
        h('button', { class: 'btn danger', type: 'button', disabled: a.status === 'building', onclick: () => remove(a) }, t('common.delete'))));
  };
  const remove = (a: Area) => {
    const d = modal({
      title: `${t('common.delete')} · ${a.name}`,
      body: h('p', {}, t('area.deleteText')),
      actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.cancel')),
        h('button', { class: 'btn danger', onclick: async () => {
          try { await api.deleteArea(a.id); d.close(); areas = areas.filter((x) => x.id !== a.id); render(); } catch (e) { toast((e as Error).message, 'error'); }
        } }, t('common.delete'))],
    });
  };
  const render = () => {
    body.replaceChildren(...areas.map(rowOf));
    empty.hidden = areas.length > 0;
  };
  const upsert = (a: Area) => {
    const i = areas.findIndex((x) => x.id === a.id);
    if (i >= 0) areas[i] = a; else areas.push(a);
    render();
  };
  const reload = async () => { areas = await api.areas(projectId); render(); };
  await reload();

  const live = connectLive(() => {});
  live.on((msg) => {
    if (msg.projectId !== projectId) return;
    // Progress updates only that row's cloud cell (twice a second at most).
    if (msg.type === 'area-log' && msg.progress) {
      const id = Number(msg.areaId);
      progress.set(id, msg.progress as AreaProgress);
      const a = areas.find((x) => x.id === id);
      const cell = body.querySelector(`tr[data-area="${id}"] .area-cloud`);
      if (a && cell) { if (a.status !== 'building') a.status = 'building'; cell.replaceChildren(cloud(a)); }
      return;
    }
    if (msg.type === 'area-changed' || msg.type === 'area-deleted') for (const id of [Number(msg.areaId)]) if (!Number.isNaN(id)) progress.delete(id);
    // An edit in progress (a name being typed) is not overwritten by a live refresh of another row.
    if (msg.type === 'area-changed' || msg.type === 'area-deleted' || msg.type === 'area-status') {
      if (document.activeElement instanceof HTMLInputElement && body.contains(document.activeElement)) return;
      void reload();
    }
  });
}
