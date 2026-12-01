// Interface texts in English and Slovak. t('key') returns the text in the chosen language,
// falling back to English, then to the key itself.
import { getPref, setPref } from './prefs';
import { en, sk } from './texts';

export type Key = keyof typeof en;
export type Lang = 'en' | 'sk';
const tables: Record<Lang, Partial<Record<Key, string>>> = { en, sk };

function storedLang(): Lang {
  try { const v = localStorage.getItem('tp-lang'); if (v === 'en' || v === 'sk') return v; } catch { /* storage blocked */ }
  return navigator.language?.toLowerCase().startsWith('sk') ? 'sk' : 'en';
}

let lang: Lang = storedLang();
export const getLang = () => lang;
export function setLang(l: Lang, remember = true) {
  lang = l;
  try { localStorage.setItem('tp-lang', l); } catch { /* storage blocked */ }
  if (remember) setPref('lang', l);
}

/** After the user's settings are loaded: their language wins over this browser's. */
export function applyLangPref() {
  const l = getPref<string>('lang');
  if ((l === 'en' || l === 'sk') && l !== lang) setLang(l, false);
}
export function t(key: Key): string {
  return tables[lang][key] ?? en[key] ?? key;
}
