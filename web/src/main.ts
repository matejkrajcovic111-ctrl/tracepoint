// App entry: who is signed in, then either the projects home or a project workspace (/project/:id).
import './styles/dockview.css';
import './styles/base.css';
import './styles/app.css';
import { api, type User } from './api';
import { renderHome } from './home';
import { toast } from './dom';
import { applyLangPref, t } from './i18n';
import { loadPrefs } from './prefs';
import { applyTheme } from './theme';

async function start() {
  applyTheme();
  const root = document.getElementById('app')!;
  let user: User | null = null;
  try {
    user = (await api.session()).user;
  } catch {
    root.textContent = t('app.unreachable');
    return;
  }
  if (!user) { location.href = '/login'; return; }
  await loadPrefs(user.id);
  applyTheme();
  applyLangPref();
  const m = location.pathname.match(/^\/project\/(\d+)(\/areas)?$/);
  const area = Number(new URLSearchParams(location.search).get('area')) || null;
  try {
    // A project's code (3D view, point clouds, panels) loads only when a project is opened: the projects page does
    // not need it, and it is most of the app.
    if (m?.[2]) await (await import('./areas/screen')).renderAreas(root, user, Number(m[1]));
    else if (m) await (await import('./workspace')).openWorkspace(root, user, Number(m[1]), area);
    else await renderHome(root, user);
  } catch (err) {
    toast((err as Error).message, 'error', 8000);
    if (m) setTimeout(() => (location.href = '/'), 1500);
  }
}

start();
