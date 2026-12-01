// Projects home: the list of projects the user may open; the master can create projects and manage users.
import { BookOpen, FolderPlus, LogOut, Maximize, Minimize, MoreHorizontal, Moon, Trash2, Users } from 'lucide';
import { openBin } from './bin';
import { api, type Project, type User } from './api';
import { field, fmtInt, h, icon, modal, toast } from './dom';
import { getLang, t, type Key } from './i18n';
import { contextMenu } from './menu';
import { openNoiseDialog } from './noise';
import { openDensifyDialog } from './densifydialog';
import { openClassifyDialog } from './classifydialog';
import { openPointExportDialog } from './pointexportdialog';
import { applyTheme } from './theme';
import { openUsersDialog } from './users';
import { toggleFullscreen } from './fullscreen';
import { REPO_URL, VERSION } from './version';

/** Full screen on or off: the browser's tabs and address bar hide, like a desktop app (also View → Full screen). */
export function fullscreenToggle() {
  void toggleFullscreen(document, navigator as Parameters<typeof toggleFullscreen>[1]).catch(() => {});
}

export function topBar(user: User, extra: Node[] = []) {
  const fsBtn = h('button', { class: 'icon-btn', title: t('view.fullscreen'), type: 'button', onclick: fullscreenToggle }, icon(Maximize));
  document.addEventListener('fullscreenchange', () => fsBtn.replaceChildren(icon(document.fullscreenElement ? Minimize : Maximize)));
  return h('header', { class: 'topbar' },
    h('a', { class: 'brand', href: '/', title: t('home.projects') }, h('img', { src: '/favicon.svg', alt: '' }), h('span', {}, 'tracepoint')),
    // The version; with a public repository it links there (the source, issues and releases).
    REPO_URL ? h('a', { class: 'app-version', href: REPO_URL, target: '_blank', rel: 'noopener', title: `tracepoint ${VERSION} · GitHub` }, `v${VERSION}`)
      : h('span', { class: 'app-version', title: `tracepoint ${VERSION}` }, `v${VERSION}`),
    ...extra,
    h('div', { class: 'spacer' }),
    h('button', { class: 'icon-btn', title: t('view.theme'), type: 'button', onclick: () => {
      applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
    } }, icon(Moon)),
    fsBtn,
    h('div', { class: 'user-chip', title: user.username },
      h('span', {}, user.displayName),
      h('span', { class: `badge ${user.role === 'master' ? 'accent' : ''}` }, t(user.role === 'master' ? 'users.role.master' : 'users.role.worker'))),
    h('button', { class: 'icon-btn', title: t('user.signOut'), type: 'button', onclick: async () => { await api.logout(); location.href = '/login'; } }, icon(LogOut)));
}

/** The project's clouds from above; the folder icon while it is drawn or when it cannot be. */
function thumbImage(src: string) {
  const img = h('img', { src, alt: '', loading: 'lazy', decoding: 'async' }) as HTMLImageElement;
  img.addEventListener('error', () => img.replaceWith(icon(FolderPlus, 28)), { once: true });
  return img;
}

export async function renderHome(root: HTMLElement, user: User) {
  const list = h('div', { class: 'project-grid' });
  // The guide, for everyone: its own tab, so it can stay open next to the work.
  const guide = h('a', { class: 'btn guide-btn', href: getLang() === 'en' ? '/guide' : '/navod', target: '_blank', rel: 'noopener', title: t('home.guideHint') }, icon(BookOpen), t('home.guide'));
  const actions = user.role === 'master' ? [
    h('button', { class: 'btn master', type: 'button', title: t('home.bin'), onclick: () => openBin(() => void refresh()) }, icon(Trash2), t('home.bin')),
    h('button', { class: 'btn master', type: 'button', onclick: () => openUsersDialog(user) }, icon(Users), t('home.users')),
    h('button', { class: 'btn primary master', type: 'button', onclick: () => newProject() }, icon(FolderPlus), t('home.newProject')),
  ] : [];
  root.replaceChildren(h('div', { class: 'home' }, topBar(user),
    h('main', { class: 'home-main' },
      h('div', { class: 'home-head' }, h('h1', {}, t('home.projects')), h('div', { class: 'actions' }, guide, ...actions)),
      list)));

  const card = (p: Project) => {
    const el = h('a', { class: 'project-card', href: `/project/${p.id}` },
    h('div', { class: 'thumb' }, p.thumbnail ? thumbImage(p.thumbnail) : icon(FolderPlus, 28)),
    h('div', { class: 'meta' },
      h('h3', {}, p.name),
      p.description ? h('p', { class: 'dim' }, p.description) : null,
      h('div', { class: 'facts' },
        h('span', {}, `${p.scanCount} ${t('project.scans').toLowerCase()}`),
        h('span', {}, `${fmtInt(p.pointCount)} ${t('project.points')}`),
        h('span', { class: 'faint' }, new Date(p.createdAt).toLocaleDateString())),
      noiseLine(p)),
    user.role === 'master' ? h('button', { class: 'icon-btn card-more master', type: 'button', title: t('home.actions'), onclick: (e: Event) => {
      e.preventDefault(); e.stopPropagation();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      projectMenu(p, r.left, r.bottom + 2);
    } }, icon(MoreHorizontal, 16)) : null);
    // Right-click (master): the project's actions.
    if (user.role === 'master') el.addEventListener('contextmenu', (e) => { e.preventDefault(); projectMenu(p, e.clientX, e.clientY); });
    return el;
  };

  const projectMenu = (p: Project, x: number, y: number) => contextMenu(x, y, [
    { label: t('home.open'), action: () => (location.href = `/project/${p.id}`) },
    { label: `${t('area.screen')}…`, master: true, action: () => (location.href = `/project/${p.id}/areas`) },
    { label: `${t('common.rename')}…`, master: true, action: () => renameProject(p) },
    { label: `${t('home.assignUsers')}…`, master: true, action: () => assignUsers(p) },
    { label: p.noise?.notCleaned ? `${t('noise.button')} (${t('noise.newCount').replace('{n}', String(p.noise.notCleaned))})` : t('noise.button'),
      master: true, action: () => openNoiseDialog(p, () => void refresh()) },
    { label: `${t('classify.title')}…`, master: true, action: () => openClassifyDialog(p, () => void refresh()) },
    { label: `${t('pexport.title')}…`, master: true, action: () => openPointExportDialog({ projectId: p.id, projectName: p.name, isMaster: true }) },
    { label: p.denseScanIds.length ? `${t('densify.title')}… (${p.denseScanIds.length})` : `${t('densify.title')}…`,
      master: true, action: () => void openDensifyDialog(p, () => void refresh()) },
    ...(p.noise?.running || p.noise?.preview ? [{ label: t('noise.stopMenu'), master: true, action: async () => {
      try {
        const r = await api.stopNoise(p.id);
        toast(r.finishing ? t('noise.stoppedFinishing') : t('noise.stopped'), 'ok');
      } catch (e) { toast((e as Error).message, 'error'); }
      void refresh();
    } }] : []),
    { separator: true, label: '' },
    { label: `${t('common.delete')}…`, danger: true, action: () => deleteProject(p) },
  ]);

  const renameProject = (p: Project) => {
    const name = h('input', { class: 'input', value: p.name });
    const desc = h('textarea', { class: 'input' }, p.description ?? '');
    const err = h('div', { class: 'error-text' });
    const d = modal({
      title: t('common.rename'),
      body: h('div', {}, field(t('project.name'), name), field(t('project.description'), desc), err),
      actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.cancel')),
        h('button', { class: 'btn primary', onclick: async () => {
          try { await api.updateProject(p.id, { name: name.value, description: desc.value }); d.close(); await refresh(); } catch (e) { err.textContent = (e as Error).message; }
        } }, t('common.save'))],
    });
  };

  const assignUsers = async (p: Project) => {
    let users, members: number[];
    try { [users, members] = await Promise.all([api.users(), api.projectMembers(p.id)]); } catch (e) { toast((e as Error).message, 'error'); return; }
    const chosen = new Set(members);
    const workers = users.filter((u) => u.role === 'worker' && u.active);
    const masters = users.filter((u) => u.role === 'master' && u.active);
    const row = (u: typeof users[number], locked: boolean) => {
      const box = h('input', { type: 'checkbox', checked: locked || chosen.has(u.id), disabled: locked });
      box.addEventListener('change', () => { if (box.checked) chosen.add(u.id); else chosen.delete(u.id); });
      return h('label', { class: 'check member-row' }, box, h('span', {}, u.displayName), h('span', { class: 'faint' }, u.username),
        locked ? h('span', { class: 'badge accent' }, t('users.role.master')) : null);
    };
    const err = h('div', { class: 'error-text' });
    const d = modal({
      title: `${t('home.assignUsers')} · ${p.name}`,
      body: h('div', {},
        workers.length ? h('div', { class: 'member-list' }, ...workers.map((u) => row(u, false))) : h('p', { class: 'faint' }, t('home.noWorkers')),
        masters.length ? h('div', { class: 'member-list', style: 'margin-top:8px' }, ...masters.map((u) => row(u, true))) : null,
        err),
      actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.cancel')),
        h('button', { class: 'btn primary', onclick: async () => {
          try { await api.setProjectMembers(p.id, [...chosen].filter((id) => workers.some((w) => w.id === id))); d.close(); toast(t('home.assignSaved'), 'ok'); } catch (e) { err.textContent = (e as Error).message; }
        } }, t('common.save'))],
    });
  };

  const deleteProject = (p: Project) => {
    const confirm = h('input', { class: 'input', placeholder: p.name, autocomplete: 'off' });
    const err = h('div', { class: 'error-text' });
    const go = h('button', { class: 'btn danger', disabled: true }, t('common.delete')) as HTMLButtonElement;
    confirm.addEventListener('input', () => { go.disabled = confirm.value !== p.name; });
    const d = modal({
      title: `${t('common.delete')} · ${p.name}`,
      body: h('div', {},
        h('p', {}, t('home.deleteText')),
        h('p', { class: 'warn-line' }, t('home.deleteNote')),
        field(t('home.deleteConfirm'), confirm), err),
      actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.cancel')), go],
    });
    go.addEventListener('click', async () => {
      go.disabled = true;
      try { await api.deleteProject(p.id, confirm.value); d.close(); toast(`${p.name}: ${t('home.deleted')}`, 'ok'); await refresh(); } catch (e) { err.textContent = (e as Error).message; go.disabled = false; }
    });
  };

  // Masters: the noise cleaning on the card – due (scans not cleaned since upload) or its progress.
  const noiseLine = (p: Project) => {
    const n = p.noise;
    if (!n) return null;
    const auto = n.auto ? h('div', { class: 'card-noise dim' }, t('noise.cardAuto').replace('{level}', t(`noise.${n.auto}` as Key))) : '';
    const run = n.running ?? n.preview;
    if (run) {
      const label = n.running ? `${t('noise.title')} ${run.percent} %` : t('noise.cardPreview').replace('{p}', String(run.percent));
      return h('div', {}, h('div', { class: 'card-noise' },
        h('div', { class: 'progress' }, h('div', { class: 'progress-fill', style: `width:${run.percent}%` })),
        h('span', { class: 'dim' }, `${label} (${run.done}/${run.total})`)), auto);
    }
    return h('div', {}, n.notCleaned ? h('div', { class: 'card-noise noise-due' }, t('noise.cardDue').replace('{n}', String(n.notCleaned))) : '', auto);
  };
  let poll: ReturnType<typeof setTimeout> | null = null;

  const refresh = async () => {
    const projects = await api.projects();
    if (poll) clearTimeout(poll);
    // Follow a running cleaning on the cards.
    if (projects.some((p) => p.noise?.running || p.noise?.preview)) poll = setTimeout(() => { if (list.isConnected) void refresh(); }, 3000);
    list.replaceChildren(...(projects.length ? projects.map(card)
      : [h('div', { class: 'empty' }, t(user.role === 'master' ? 'home.empty' : 'home.emptyWorker'))]));
  };

  const newProject = () => {
    const name = h('input', { class: 'input' });
    const desc = h('textarea', { class: 'input' });
    const err = h('div', { class: 'error-text' });
    const d = modal({
      title: t('home.newProject'),
      body: h('div', {}, field(t('project.name'), name), field(t('project.description'), desc), err),
      actions: [h('button', { class: 'btn', onclick: () => d.close() }, t('common.cancel')),
        h('button', { class: 'btn primary', onclick: async () => {
          try { const p = await api.createProject(name.value, desc.value); location.href = `/project/${p.id}`; } catch (e) { err.textContent = (e as Error).message; }
        } }, t('common.create'))],
    });
  };

  await refresh();
}
