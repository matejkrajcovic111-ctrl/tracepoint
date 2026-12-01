// Menu bar with dropdowns (File, Edit, View, …). Items can be disabled with a reason shown as tooltip, carry a tick
// (checked) and open a submenu (View → Windows).
import { h } from './dom';

export interface MenuItem {
  label: string;
  shortcut?: string;
  action?: () => void;
  disabled?: boolean | string; // a string is the reason, shown as tooltip
  checked?: () => boolean;
  separator?: boolean;
  /** Items of a submenu that opens to the side on hover or click. */
  submenu?: () => MenuItem[];
  /** Keep the menu open after the action (for ticking several windows in a row). */
  keepOpen?: boolean;
  /** Shown in the danger colour (delete). */
  danger?: boolean;
  /** Only masters see it: shown in the master colour (red). */
  master?: boolean;
}
export interface Menu { label: string; items: () => MenuItem[]; /** Only masters have it: red. */ master?: boolean }

export function menuBar(menus: Menu[]): HTMLElement {
  const bar = h('nav', { class: 'menubar', role: 'menubar' });
  let open: { button: HTMLElement; panels: HTMLElement[]; menu: Menu } | null = null;

  const close = () => {
    if (!open) return;
    for (const p of open.panels) p.remove();
    open.button.classList.remove('open');
    open = null;
  };

  /** Build one dropdown panel; `depth` 0 is the main dropdown, 1 a submenu. */
  const buildPanel = (items: MenuItem[], depth: number, rerender: () => void): HTMLElement => {
    const panel = h('div', { class: 'menu-panel', role: 'menu' });
    for (const item of items) {
      if (item.separator) { panel.append(h('div', { class: 'menu-sep' })); continue; }
      const disabled = !!item.disabled;
      const row = h('button', {
        class: `menu-item${item.submenu ? ' has-sub' : ''}${item.master ? ' master' : ''}${item.danger ? ' danger' : ''}`, role: 'menuitem', type: 'button', disabled,
        title: typeof item.disabled === 'string' ? item.disabled : undefined,
        'aria-haspopup': item.submenu ? 'menu' : undefined,
        'aria-checked': item.checked ? String(item.checked()) : undefined,
      },
      h('span', { class: 'check' }, item.checked?.() ? '✓' : ''),
      h('span', { class: 'label' }, item.label),
      h('span', { class: 'shortcut' }, item.submenu ? '›' : (item.shortcut ?? '')));
      const openSub = () => {
        if (!open) return;
        for (const p of open.panels.splice(depth + 1)) p.remove();
        for (const r of panel.querySelectorAll('.menu-item.sub-open')) r.classList.remove('sub-open');
        if (!item.submenu || disabled) return;
        const sub = buildPanel(item.submenu(), depth + 1, () => { openSub(); });
        const r = row.getBoundingClientRect();
        document.body.append(sub);
        const w = sub.offsetWidth;
        sub.style.left = `${r.right + w + 4 > innerWidth ? r.left - w - 2 : r.right + 2}px`;
        sub.style.top = `${Math.min(r.top - 4, innerHeight - sub.offsetHeight - 8)}px`;
        row.classList.add('sub-open');
        open.panels.push(sub);
      };
      row.addEventListener('mouseenter', openSub);
      row.addEventListener('click', () => {
        if (item.submenu) { openSub(); return; }
        if (item.keepOpen) { item.action?.(); rerender(); return; }
        close();
        item.action?.();
      });
      panel.append(row);
    }
    return panel;
  };

  const show = (button: HTMLElement, menu: Menu) => {
    close();
    const panel = buildPanel(menu.items(), 0, () => show(button, menu));
    const r = button.getBoundingClientRect();
    panel.style.left = `${r.left}px`;
    panel.style.top = `${r.bottom + 2}px`;
    document.body.append(panel);
    button.classList.add('open');
    open = { button, panels: [panel], menu };
  };

  for (const menu of menus) {
    const button = h('button', { class: `menubar-btn${menu.master ? ' master' : ''}`, type: 'button', role: 'menuitem' }, menu.label);
    button.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (open?.button === button) close(); else show(button, menu);
    });
    button.addEventListener('mouseenter', () => { if (open && open.button !== button) show(button, menu); });
    bar.append(button);
  }
  document.addEventListener('mousedown', (e) => {
    if (open && !open.panels.some((p) => p.contains(e.target as Node)) && !bar.contains(e.target as Node)) close();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  return bar;
}

/** A right-click menu at the pointer. Closes on any click outside, Escape, scrolling or resizing. */
export function contextMenu(x: number, y: number, items: MenuItem[]) {
  document.querySelector('.menu-panel.context')?.remove();
  const panel = h('div', { class: 'menu-panel context', role: 'menu' });
  const close = () => {
    panel.remove();
    document.removeEventListener('mousedown', outside, true);
    document.removeEventListener('keydown', onKey, true);
    removeEventListener('resize', close);
    removeEventListener('scroll', close, true);
  };
  const outside = (e: MouseEvent) => { if (!panel.contains(e.target as Node)) close(); };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  for (const item of items) {
    if (item.separator) { panel.append(h('div', { class: 'menu-sep' })); continue; }
    const row = h('button', {
      class: `menu-item${item.danger ? ' danger' : ''}${item.master ? ' master' : ''}`, role: 'menuitem', type: 'button', disabled: !!item.disabled,
      title: typeof item.disabled === 'string' ? item.disabled : undefined,
    }, h('span', { class: 'check' }, item.checked?.() ? '✓' : ''), h('span', { class: 'label' }, item.label), h('span', { class: 'shortcut' }, item.shortcut ?? ''));
    row.addEventListener('click', () => { close(); item.action?.(); });
    panel.append(row);
  }
  document.body.append(panel);
  const w = panel.offsetWidth, hgt = panel.offsetHeight;
  panel.style.left = `${Math.min(x, innerWidth - w - 6)}px`;
  panel.style.top = `${Math.min(y, innerHeight - hgt - 6)}px`;
  setTimeout(() => {
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', onKey, true);
    addEventListener('resize', close);
    addEventListener('scroll', close, true);
  });
  (panel.querySelector('.menu-item:not(:disabled)') as HTMLElement | null)?.focus();
  return close;
}
