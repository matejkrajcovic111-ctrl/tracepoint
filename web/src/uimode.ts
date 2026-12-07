// Which interface this user chose: the simpler one (default) or the classic one (the interface as it was before
// 2026-12-08, kept exactly for those who prefer it). Read once at start; switching saves the choice and reloads.
import { getPref, setPref, flushPrefs } from './prefs';

export function classicUi(): boolean { return getPref<boolean>('ui-classic') === true; }

export async function setClassicUi(on: boolean) {
  setPref('ui-classic', on);
  await flushPrefs().catch(() => {});
  location.reload();
}
