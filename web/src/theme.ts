// Light/dark theme: follows the user (prefs.ts); this browser keeps a copy for the sign-in page.
import { getPref, setPref } from './prefs';

export function applyTheme(theme?: 'light' | 'dark') {
  if (theme) setPref('theme', theme);
  let current = theme ?? getPref<string>('theme');
  try {
    if (current) localStorage.setItem('tp-theme', current);
    else current = localStorage.getItem('tp-theme') ?? undefined;
  } catch { /* storage blocked */ }
  document.documentElement.dataset.theme = current === 'light' ? 'light' : 'dark';
}
