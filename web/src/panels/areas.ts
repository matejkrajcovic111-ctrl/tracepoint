// Work areas panel (masters, like Layers): every area with its colour and worker; the eye shows or hides its 3D
// block, all on / all off, click to fly to it, open it on its own. What is hidden is remembered per project.
import { Eye, EyeOff, LandPlot, Pencil, Settings2, SquareArrowOutUpRight, Trash2 } from 'lucide';
import { api, type Area } from '../api';
import { fmtInt, h, icon, iconButton, modal, toast } from '../dom';
import { t } from '../i18n';
import { getPref, setPref } from '../prefs';
import { replaceKeepingScroll } from '../keepscroll';

export interface AreasPanelHooks {
  /** Which areas show (their ids); called on every change. */
  onVisible: (hidden: Set<number>) => void;
  /** Fly to an area. */
  focus: (a: Area) => void;
  /** Start drawing a new area. */
  draw: () => void;
  /** Edit an area's outline (corner handles over the view). */
  edit: (a: Area) => void;
  /** An area was deleted here (reload the list). */
  deleted: (id: number) => void;
}

export class AreasPanel {
  readonly element = h('div', { class: 'panel areas-panel' });
  private readonly list = h('div', { class: 'tree area-list' });
  private areas: Area[] = [];
  private readonly hidden: Set<number>;
  private readonly key: string;

  constructor(private readonly projectId: number, private readonly hooks: AreasPanelHooks) {
    this.key = `areas-hidden-${projectId}`;
    this.hidden = new Set(getPref<number[]>(this.key) ?? []);
    this.element.append(
      h('div', { class: 'panel-toolbar' },
        iconButton(LandPlot, `${t('cad.tool.area')} (AREA)`, () => hooks.draw(), 'master'),
        h('div', { class: 'spacer' }),
        // Icons only: the panel is narrow, words would not fit.
        iconButton(Eye, t('area.allOn'), () => this.setAll(true)),
        iconButton(EyeOff, t('area.allOff'), () => this.setAll(false)),
        h('a', { class: 'icon-btn master', href: `/project/${projectId}/areas`, title: t('area.manage') }, icon(Settings2, 16))),
      this.list);
    this.render();
  }

  get hiddenIds() { return this.hidden; }

  set(areas: Area[]) { this.areas = areas; this.render(); }

  private save() {
    setPref(this.key, [...this.hidden]);
    this.hooks.onVisible(this.hidden);
    this.render();
  }

  private setAll(on: boolean) {
    this.hidden.clear();
    if (!on) for (const a of this.areas) this.hidden.add(a.id);
    this.save();
  }

  private toggle(id: number) {
    if (this.hidden.has(id)) this.hidden.delete(id); else this.hidden.add(id);
    this.save();
  }

  /** Delete an area (what was drawn in it stays in the whole project). */
  private remove(a: Area) {
    const go = h('button', { class: 'btn danger', type: 'button' }, t('common.delete')) as HTMLButtonElement;
    const d = modal({
      title: `${t('common.delete')} · ${a.name}`,
      body: h('p', {}, t('area.deleteText')),
      actions: [h('button', { class: 'btn', type: 'button', onclick: () => d.close() }, t('common.cancel')), go],
    });
    go.addEventListener('click', async () => {
      go.disabled = true;
      try {
        await api.deleteArea(a.id);
        d.close();
        this.hidden.delete(a.id);
        this.areas = this.areas.filter((x) => x.id !== a.id);
        this.render();
        this.hooks.deleted(a.id);
      } catch (e) { toast((e as Error).message, 'error'); go.disabled = false; }
    });
  }

  private render() {
    if (!this.areas.length) { replaceKeepingScroll(this.list, h('div', { class: 'panel-empty' }, t('area.noneHint'))); return; }
    replaceKeepingScroll(this.list, ...this.areas.map((a) => {
      const on = !this.hidden.has(a.id);
      const objects = `${fmtInt(a.objectCount)} ${t('area.objects')}`;
      const row = h('div', { class: `tree-row layer-row area-row${on ? '' : ' muted'}`, title: a.name },
        iconButton(on ? Eye : EyeOff, t('area.show'), () => this.toggle(a.id)),
        h('span', { class: 'swatch', style: `background:${a.color}` }),
        h('div', { class: 'tree-main clickable', onclick: () => this.hooks.focus(a) },
          h('div', { class: 'tree-label' }, a.name),
          h('div', { class: 'tree-sub faint' }, h('span', {}, a.workerName ?? t('area.noWorker')), h('span', {}, `· ${objects}`))),
        iconButton(Pencil, t('area.edit'), () => this.hooks.edit(a), 'master'),
        h('a', { class: 'icon-btn', href: `/project/${this.projectId}?area=${a.id}`, title: t('area.open') }, icon(SquareArrowOutUpRight, 14)),
        iconButton(Trash2, t('common.delete'), () => this.remove(a), 'master'));
      return row;
    }));
  }
}
