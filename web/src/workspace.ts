// Project workspace: menu bar + toolbar, dockable panels around the 3D view, status bar.
// Panels can be closed, reopened (Window menu), resized, moved, tabbed, floated or popped out;
// the layout is remembered per user in this browser.
import { gridBearingToTrue, mapsEmbedUrl, mapsUrl, sjtskToWgs84, streetViewEmbedUrl, streetViewUrl } from './geo';
import { showInMapWindow } from './mapwindow';
import { createPhotoController } from './photoview';
import { STREET_VIEW_MAX_HEIGHT, streetViewAllowed } from './viewer/groundlookup';
import { MAPS_SVG, PEGMAN_SVG, SPOTS_SVG } from './googleicons';
import {
  AreaIcon, AreasHiddenIcon, PlanAreaIcon, VolumeIcon, ContourIcon, CommentIcon, AreasShownIcon, BreakIcon, CircleIcon, ClipBoxIcon, DistanceIcon, ExtendIcon, LayersIcon,
  IntersectionIcon, MatchPropIcon, PanIcon, PointIcon, PolyCleanIcon, PolylineIcon, SelectIcon, TopViewIcon, TrimIcon,
} from './cadicons';
import { polygonCleaner } from './polycleanui';
import { deletionsController, type CleanBody } from './deletionsui';
import { ParcelLayer } from './viewer/parcellayer';
import { symbolKeyButton } from './symbolkeyui';
import { createDockview, type DockviewApi, type IContentRenderer } from 'dockview-core';
import { api, setAreaContext, type Area, type Comment as PinnedComment, type Entity, type Layer, type Project, type User, type V3 } from './api';
import { AreaBlocks } from './areas/blocks';
import { openAreaDialog } from './areas/dialog';
import { areaExtent, scanTouchesArea, showsInArea, type P2 } from './areas/geom';
import { areaEditor } from './areas/edit';
import { areaLasso } from './areas/lasso';
import { CadController, TOOL_KEYS } from './cad/controller';
import { COMMAND_ALIAS, COMMANDS, commandLabel } from './cad/commands';
import { CadRenderer } from './cad/render';
import type { ToolName } from './cad/tools';
import { layerColor } from './cad/aci';
import { CadModel } from './cad/model';
import { fmtBytes, h, icon, setMessageSlot, toast } from './dom';
import { fullscreenToggle, topBar } from './home';
import { getLang, setLang, t, type Key } from './i18n';
import { connectLive } from './live';
import { contextMenu, menuBar, type Menu, type MenuItem } from './menu';
import { moveToolbar, normalizeToolbars, toggleToolbar } from './toolbarstate';
import { closedAtStart, columnOf, defaultColumns, isLegacyLayout, layoutPrefKey, toolbarPrefKey } from './docklayout';
import { classicUi, setClassicUi } from './uimode';
import { Quantity } from './quantity';
import { addContours } from './contours';
import { Comments } from './comments';
import { startTour } from './tour';
import { clearPref, getPref, setPref } from './prefs';
import { DisplayPanel } from './panels/display';
import { PropertiesPanel } from './panels/properties';
import { openExport, openImport } from './importexport';
import { openPointExportDialog } from './pointexportdialog';
import { CadSettingsPanel } from './panels/cadsettings';
import { LayersPanel } from './panels/layers';
import { ToolPanel } from './panels/tool';
import { DrawAids } from './cad/aids';
import { ScansPanel } from './panels/scans';
import { AreasPanel } from './panels/areas';
import { applyTheme } from './theme';
import { fmtRate, observeTraffic, traffic } from './traffic';
import { openChangePassword, openUsersDialog } from './users';
import { ClipBoxTool } from './viewer/clipbox';
import { clipOverlay } from './clipui';
import { PointView, type Pick } from './viewer/pointview';
import { workerStart } from './areas/start';
import { authorColor } from './history/describe';
import { openHistory, openRecentChanges, type HistoryContext } from './history/dialogs';

const LAYOUT_VERSION = 4; // 2: Display panel; 3: panels are boxes over the 3D view; 4: panels docked beside it
const PANELS: { id: string; title: Key }[] = [
  { id: 'project', title: 'panel.project' },
  { id: 'layers', title: 'panel.layers' },
  { id: 'properties', title: 'panel.properties' },
  { id: 'display', title: 'panel.display' },
  { id: 'cad', title: 'panel.cad' },
  { id: 'tool', title: 'panel.tool' },
  { id: 'command', title: 'panel.command' },
  { id: 'areas', title: 'panel.areas' },
  { id: 'comments', title: 'panel.comments' },
];
/** Panels only masters have: the clouds of the whole project and the work areas (workers work in their area). */
const MASTER_PANELS = new Set(['project', 'areas']);

class Static implements IContentRenderer {
  constructor(readonly element: HTMLElement) {}
  init() {}
}

/** A worker opening a project goes to their area (one) or chooses (several); with none they are told so. Workers have
 *  no whole-project view, so nothing else opens. */
function workerLanding(root: HTMLElement, projectId: number, areas: Area[]) {
  const where = workerStart(areas);
  if ('go' in where) { location.replace(`/project/${projectId}?area=${where.go}`); return; }
  root.replaceChildren(h('div', { class: 'worker-landing' }, h('div', { class: 'card' },
    h('h2', {}, t('choose' in where ? 'area.choose' : 'area.workerNoneTitle')),
    'choose' in where
      ? h('div', { class: 'area-choose' }, ...areas.map((a) => h('a', { class: 'btn area-choice', href: `/project/${projectId}?area=${a.id}` },
        h('span', { class: 'swatch', style: `background:${a.color}` }), a.name)))
      : h('p', { class: 'faint' }, t('area.workerNone')),
    h('a', { class: 'btn', href: '/' }, t('area.backToProjects')))));
}

export async function openWorkspace(root: HTMLElement, user: User, projectId: number, areaId: number | null = null) {
  const project: Project = await api.project(projectId);
  let areas: Area[] = await api.areas(projectId).catch(() => []);
  const area = areaId == null ? null : areas.find((a) => a.id === areaId) ?? null;
  if (areaId != null && !area) { toast(t('area.gone'), 'error'); location.replace(`/project/${projectId}`); return; }
  if (!area && user.role !== 'master') { workerLanding(root, projectId, areas); return; }
  // Every request from here on says which area it works in: the server files new drawing there.
  setAreaContext(area?.id ?? null);
  document.title = `${area ? `${area.name} · ` : ''}${project.name} · tracepoint`;

  // ---- status bar ---------------------------------------------------------------------------
  const aids = new DrawAids();
  const coords = h('span', { class: 'mono coords' }, 'X –  Y –  Z –');
  const liveState = h('span', { class: 'live-state' }, t('status.offline'));
  const trafficEl = h('span', { class: 'traffic mono' }, '↓ 0 B/s ↑ 0 B/s');
  // Routine messages ("saved", "exported") show here instead of popping up; errors still pop up.
  const messageEl = h('span', { class: 'status-message', role: 'status' });
  setMessageSlot(messageEl);
  const layerChip = h('button', { class: 'chip layer-chip', type: 'button', title: t('panel.layers'), onclick: () => showPanel('layers') });
  const statusBar = h('footer', { class: 'statusbar' },
    coords,
    h('span', { class: 'sep' }),
    aids.element,
    h('span', { class: 'sep' }),
    messageEl,
    layerChip,
    h('span', { class: 'sep' }),
    h('span', { class: 'faint' }, area ? `${project.name} · ${area.name}` : project.name),
    h('span', { class: 'sep' }),
    trafficEl,
    liveState);
  const fmt = (v: number) => v.toFixed(3);
  const showCursor = (p: Pick | null) => {
    coords.textContent = p ? `X ${fmt(p.position[0])}  Y ${fmt(p.position[1])}  Z ${fmt(p.position[2])}` : 'X –  Y –  Z –';
  };

  // ---- 3D view ------------------------------------------------------------------------------
  const viewportEl = h('div', { class: 'viewport' });
  let view: PointView | null = null;
  let clip: ClipBoxTool | null = null;
  let photos: ReturnType<typeof createPhotoController> | null = null;
  const scans = new ScansPanel(project, user, () => view);
  const display = new DisplayPanel(user.id);
  const cadSettings = new CadSettingsPanel();
  const cad = new CadModel(project.id);
  // Who drew what, and when: History of one object (everyone), Recent changes and restoring (masters).
  const historyCtx: HistoryContext = {
    isMaster: user.role === 'master',
    layerName: (id) => cad.layer(id)?.name ?? '?',
    put: (e) => cad.upsertEntity(e),
    show: (id) => controller?.showEntity(id) ?? false,
  };
  const propsPanel = new PropertiesPanel(cad, user.id, (id) => { void openHistory(id, historyCtx); });
  const layersPanel = new LayersPanel(cad, user);
  cad.onChange(() => {
    const l = cad.currentLayer();
    layerChip.replaceChildren(h('span', { class: 'swatch', style: `background:${l ? layerColor(l, document.documentElement.dataset.theme === 'light' ? 'light' : 'dark') : 'transparent'}` }),
      `${t('layers.current')}: ${l?.name ?? '–'}`);
  });
  cad.load().catch((e) => toast((e as Error).message, 'error'));

  /** Download through a link, so the server's file name is used. */
  const ieCtx = () => ({
    projectId: project.id, model: cad, userId: user.id,
    selectedIds: () => controller?.selectedIds() ?? [],
    centerHeight: () => {
      if (!view) return null;
      const { width, height } = view.viewportSize();
      return view.pickAt(width / 2, height / 2, 40)?.position[2] ?? null;
    },
    fit: (min: [number, number, number], max: [number, number, number]) => view?.fitExtent(min, max),
  });
  const download = (url: string) => { const a = h('a', { href: url, download: '' }); document.body.append(a); a.click(); a.remove(); };

  // ---- drawing ------------------------------------------------------------------------------
  const toolPanel = new ToolPanel();
  const cmdLog = h('div', { class: 'command-log mono' });
  const cmdInput = h('input', { class: 'command-input mono', placeholder: t('cad.commandPlaceholder'), spellcheck: false, autocomplete: 'off' }) as HTMLInputElement;
  const commandPanel = h('div', { class: `panel command${classicUi() ? '' : ' compact'}` }, cmdLog, cmdInput);
  let controller: CadController | null = null;
  let cadRenderer: CadRenderer | null = null;
  const draw = (name: ToolName) => (controller ? controller.start(name) : toast(t('cad.noView'), 'error'));
  const DRAW_TOOLS: { name: ToolName; alias: string; icon: Parameters<typeof icon>[0] }[] = [
    { name: 'point', alias: 'PO', icon: PointIcon },
    { name: 'polyline', alias: 'PL / 3P', icon: PolylineIcon }, { name: 'circle', alias: 'CI', icon: CircleIcon },
    { name: 'intersection', alias: 'IN', icon: IntersectionIcon },
  ];
  const isMaster = user.role === 'master';
  /** The classic interface (View menu): today's layout and looks, unchanged (uimode.ts). */
  const classic = classicUi();
  const layoutPref = layoutPrefKey(classic);
  const toolbarPref = toolbarPrefKey(classic);
  const panels = PANELS.filter((p) => isMaster || !MASTER_PANELS.has(p.id));
  let blocks: AreaBlocks | null = null;
  /** Volume and Area results (temporary). */
  let quantity: Quantity | null = null;
  let comments: Comments | null = null;
  /** The Comments panel's place; its content comes once the 3D view exists. */
  const commentsHost = h('div', { class: 'panel-host' });
  /** Keep or remove the points inside the clipping box (master, Point cloud menu). */
  let cleanPoints: ((mode: 'keep' | 'remove') => void) | null = null;
  /** Polygon cleaning (masters): polygons over the 3D view, then Delete selected / Delete other. */
  let polyClean: ReturnType<typeof polygonCleaner> | null = null;
  let polyBtn: HTMLElement | null = null;
  /** Drawing a work area (masters): corners over the 3D view. */
  let lasso: ReturnType<typeof areaLasso> | null = null;
  /** Editing an area's outline (masters): corner handles over the 3D view. */
  let editor: ReturnType<typeof areaEditor> | null = null;
  let areaBtn: HTMLElement | null = null;
  const drawArea = () => (controller ? controller.startArea() : toast(t('cad.noView'), 'error'));
  const areaSaved = (a: Area) => { areas = [...areas, a]; blocks?.set(shownAreas()); areasPanel.set(areas); };
  const newArea = (corners: P2[]) => void openAreaDialog(project.id, corners, areas, areaSaved);
  /** Pending deletions (instant cleaning): hidden for everyone, Apply / Undo for masters. */
  let pending: ReturnType<typeof deletionsController> | null = null;
  let parcelLayer: ParcelLayer | null = null;
  // The boxes of the areas a master sees: in an area view only that area's own.
  const shownAreas = () => (area ? areas.filter((a) => a.id === area.id) : areas);
  const areasPanel = new AreasPanel(project.id, {
    onVisible: (hidden) => blocks?.setHidden(hidden),
    focus: (a) => {
      const xs = a.polygon.map((p) => p[0]), ys = a.polygon.map((p) => p[1]);
      view?.fitExtent([Math.min(...xs), Math.min(...ys), a.minZ ?? 0], [Math.max(...xs), Math.max(...ys), a.maxZ ?? 0]);
    },
    draw: () => drawArea(),
    edit: (a) => { if (!editor) { toast(t('cad.noView'), 'error'); return; } lasso?.stop(); polyClean?.off(); controller?.stop(); editor.edit(a.id); },
    deleted: () => void reloadAreas(),
  });
  areasPanel.set(areas);
  const areaToggle = h('button', { class: 'icon-btn master', type: 'button', onclick: () => toggleAreas() });
  /** Show or hide the coloured area blocks (remembered per user). */
  const syncAreaToggle = () => {
    const on = blocks?.shown ?? true;
    // Only the icon changes (the simpler interface's name under it stays).
    const ic = icon(on ? AreasShownIcon : AreasHiddenIcon), old = areaToggle.querySelector('svg');
    if (old) old.replaceWith(ic); else areaToggle.prepend(ic);
    areaToggle.title = t('area.show');
    areaToggle.classList.toggle('active', on);
  };
  // Colours by author (masters): a legend in the 3D view; clicking a name colours only that person's drawing.
  const byAuthor = { on: false, only: null as number | null };
  const legend = h('div', { class: 'author-legend', hidden: true });
  const renderLegend = () => {
    legend.hidden = !byAuthor.on;
    if (!byAuthor.on) return;
    const people = new Map<number | null, string>();
    for (const e of cad.entities.values()) if (!people.has(e.authorId)) people.set(e.authorId, e.authorName ?? '–');
    legend.replaceChildren(h('div', { class: 'author-legend-title', title: t('history.legendHint') }, t('history.legend')),
      ...[...people].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => h('button', {
        class: `author-chip${byAuthor.only === id ? ' on' : ''}${byAuthor.only != null && byAuthor.only !== id ? ' dim' : ''}`, type: 'button',
        onclick: () => { byAuthor.only = byAuthor.only === id ? null : id; cadRenderer?.setColorByAuthor(true, byAuthor.only); renderLegend(); },
      }, h('span', { class: 'swatch', style: `background:${authorColor(id)}` }), name)));
  };
  const toggleByAuthor = () => {
    byAuthor.on = !byAuthor.on;
    byAuthor.only = null;
    cadRenderer?.setColorByAuthor(byAuthor.on);
    renderLegend();
  };
  cad.onChange(() => { if (byAuthor.on) renderLegend(); });

  const toggleAreas = () => { blocks?.setVisible(!blocks.shown); setPref('show-areas', blocks?.shown); syncAreaToggle(); };
  syncAreaToggle();

  // ---- toolbar ------------------------------------------------------------------------------
  const tool = (node: Parameters<typeof icon>[0], title: string, enabled = false, onClick?: () => void) =>
    h('button', { class: `icon-btn${enabled ? '' : ' soon'}`, title: enabled ? title : `${title} — ${t('soon')}`, type: 'button',
      onclick: () => (enabled ? onClick?.() : toast(t('soon'))) }, icon(node));
  /** The simpler interface names the main tools under their icons (classic: icons only). */
  const labelled = (b: HTMLElement, text: string) => {
    if (!classic) { b.classList.add('labelled'); b.append(h('span', { class: 'tool-label' }, text)); }
    return b;
  };
  const drawBtn = (d: (typeof DRAW_TOOLS)[number]) => {
    const b = tool(d.icon, `${t(TOOL_KEYS[d.name])} (${d.alias})`, true, () => draw(d.name)); b.dataset.tool = d.name;
    return labelled(b, t(d.name === 'polyline' ? 'tool.label.polyline' : TOOL_KEYS[d.name]));
  };
  /** Arrow (selection box) or hand (only moves the view, the default). */
  const pointerBtns = new Map<'select' | 'pan', HTMLElement>();
  const pointerBtn = (p: 'select' | 'pan') => {
    const b = h('button', { class: `icon-btn${p === 'pan' ? ' active' : ''}`, type: 'button', title: t(p === 'select' ? 'tool.selectHint' : 'tool.panHint'),
      onclick: () => controller?.setPointerTool(p) }, icon(p === 'select' ? SelectIcon : PanIcon));
    pointerBtns.set(p, b);
    return labelled(b, t(p === 'select' ? 'tool.label.select' : 'tool.label.pan'));
  };
  // Top lock: one toggle button; the 3D view tells it when the lock changes (menu or button).
  const topLockBtn = h('button', { class: 'icon-btn', type: 'button', title: t('view.topLockHint'), 'aria-pressed': 'false',
    onclick: () => view?.setTopLock(!view.topLocked) }, icon(TopViewIcon));
  const syncTopLock = (on: boolean) => { topLockBtn.classList.toggle('active', on); topLockBtn.setAttribute('aria-pressed', String(on)); };
  // Task toolbars, like QGIS: each has a grip to drag it elsewhere in the row (they wrap onto a second row when the
  // window is narrow); right-click on them or View → Toolbars switches them on and off. Saved per user.
  const bars: { id: string; name: string; buttons: (HTMLElement | null)[] }[] = [
    { id: 'nav', name: t('toolbar.nav'), buttons: [pointerBtn('select'), pointerBtn('pan')] },
    { id: 'draw', name: t('toolbar.draw'), buttons: DRAW_TOOLS.filter((d) => classic || d.name !== 'intersection').map(drawBtn) },
    { id: 'modify', name: t('toolbar.modify'), buttons: [
      // The simpler interface keeps Intersection with the other tools that work on existing lines.
      ...(classic ? [] : DRAW_TOOLS.filter((d) => d.name === 'intersection').map(drawBtn)),
      labelled(tool(TrimIcon, `${t('modify.trim')} (TR)`, true, () => controller?.runCommand('trim')), t('modify.trim')),
      labelled(tool(ExtendIcon, `${t('modify.extend')} (EX)`, true, () => controller?.runCommand('extend')), t('modify.extend')),
      labelled(tool(BreakIcon, `${t('modify.break')} (BR)`, true, () => controller?.runCommand('break')), t('modify.break')),
      // Match properties: pick an object, then click others to move them onto its layer (Enter / Esc ends).
      labelled(tool(MatchPropIcon, `${t('modify.matchprop')} (MA)`, true, () => controller?.runCommand('matchprop')), t('tool.label.match'))] },
    // Measure distance (DI): click points, the command line shows the distances; changes nothing.
    { id: 'measure', name: t('toolbar.measure'), buttons: [labelled(tool(DistanceIcon, `${t('modify.dist')} (DI)`, true, () => controller?.runCommand('dist')), t('tool.label.measure'))] },
    // Volume and Area (temporary measurements over the scans shown).
    { id: 'calc', name: t('toolbar.calc'), buttons: [
      labelled(tool(VolumeIcon, `${t('modify.volume')} (VOL)`, true, () => controller?.runCommand('volume')), t('tool.label.volume')),
      labelled(tool(PlanAreaIcon, `${t('modify.planarea')} (AA)`, true, () => controller?.runCommand('planarea')), t('tool.label.planarea')),
      labelled(tool(ContourIcon, `${t('modify.contour')} (VRS)`, true, () => controller?.runCommand('contour')), t('tool.label.contour')),
      labelled(tool(CommentIcon, `${t('modify.comment')} (KOM)`, true, () => controller?.runCommand('comment')), t('tool.label.comment'))] },
    { id: 'cloud', name: t('toolbar.cloud'), buttons: [
      labelled(tool(LayersIcon, t('panel.layers'), true, () => showPanel('layers')), t('panel.layers')),
      labelled(tool(ClipBoxIcon, t('clip.button'), true, () => clip?.toggle()), t('tool.label.clip')),
      isMaster ? (() => { const b = tool(PolyCleanIcon, t('poly.button'), true, () => { lasso?.stop(); editor?.stop(); polyClean?.toggle(); }); b.classList.add('master'); polyBtn = b; return labelled(b, t('tool.label.clean')); })() : null,
      labelled(topLockBtn, t('tool.label.top'))] },
    // Work areas: masters draw them (AREA) and can hide the coloured blocks.
    { id: 'project', name: t('toolbar.project'), buttons: [
      isMaster ? (() => { const b = tool(AreaIcon, `${t('cad.tool.area')} (AREA)`, true, () => drawArea()); b.classList.add('master'); areaBtn = b; return labelled(b, t('tool.label.workArea')); })() : null,
      isMaster ? labelled(areaToggle, t('tool.label.areas')) : null] },
  ];
  const usedBars = bars.map((b) => ({ ...b, buttons: b.buttons.filter((x): x is HTMLElement => !!x) })).filter((b) => b.buttons.length);
  const DRAG_TYPE = 'text/x-tp-toolbar';
  const barEls = new Map(usedBars.map((b) => {
    const grip = h('span', { class: 'tbar-grip', draggable: 'true', title: `${b.name} — ${t('toolbar.dragHint')}` });
    const el = h('div', { class: 'tool-group tbar', role: 'toolbar', 'aria-label': b.name, 'data-bar': b.id }, grip, ...b.buttons);
    grip.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData(DRAG_TYPE, b.id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      el.classList.add('dragging');
    });
    grip.addEventListener('dragend', () => el.classList.remove('dragging'));
    return [b.id, el] as const;
  }));
  let barState = normalizeToolbars(getPref(toolbarPref), usedBars.map((b) => b.id));
  const toolbar = h('div', { class: 'toolbar' });
  const shownBarIds = () => barState.order.filter((id) => !barState.hidden.includes(id));
  const placeBars = () => toolbar.replaceChildren(...shownBarIds().map((id) => barEls.get(id)!));
  const setBars = (next: typeof barState) => { barState = next; setPref(toolbarPref, next); placeBars(); };
  const resetBars = () => { clearPref(toolbarPref); barState = normalizeToolbars(undefined, usedBars.map((b) => b.id)); placeBars(); };
  const toolbarItems = (): MenuItem[] => usedBars.map((b) => ({
    label: b.name, checked: () => !barState.hidden.includes(b.id), keepOpen: true, action: () => setBars(toggleToolbar(barState, b.id)),
  }));
  toolbar.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes(DRAG_TYPE)) e.preventDefault(); });
  toolbar.addEventListener('drop', (e) => {
    const id = e.dataTransfer?.getData(DRAG_TYPE);
    if (!id) return;
    e.preventDefault();
    // Dropped on the left half of a toolbar: before it; on the right half: before the next one; elsewhere: at the end.
    const target = (e.target as HTMLElement).closest<HTMLElement>('.tbar');
    let before: string | null = null;
    if (target?.dataset.bar) {
      const r = target.getBoundingClientRect();
      const shown = shownBarIds();
      const i = shown.indexOf(target.dataset.bar);
      before = e.clientX < r.left + r.width / 2 ? target.dataset.bar : shown[i + 1] ?? null;
    }
    setBars(moveToolbar(barState, id, before));
  });
  toolbar.addEventListener('contextmenu', (e) => { e.preventDefault(); contextMenu(e.clientX, e.clientY, toolbarItems()); });
  placeBars();

  // ---- menus --------------------------------------------------------------------------------
  let dock: DockviewApi;
  const menus: Menu[] = [
    { label: t('menu.file'), items: () => [
      { label: t('menu.import'), action: () => openImport(ieCtx()) },
      { label: t('menu.export'), action: () => openExport(ieCtx()) },
      { separator: true, label: '' },
      { label: t('export.dxf'), action: () => download(`/api/projects/${project.id}/export.dxf`) },
      { label: t('export.dxf2d'), action: () => download(`/api/projects/${project.id}/export.dxf?mode=2d`) },
      { label: t('export.txt'), action: () => download(`/api/projects/${project.id}/export.txt`) },
      { label: t('export.layers'), action: () => download(`/api/projects/${project.id}/layers.dxf`) },
      { separator: true, label: '' },
      { label: `${t('pexport.title')}…`, action: () => openPointExportDialog({
        projectId: project.id, projectName: project.name, isMaster, area: area ? { id: area.id, name: area.name } : null,
        box: clip?.active && clip.box ? { center: [...clip.box.center], size: [...clip.box.size], yaw: clip.box.yaw } : null,
      }) },
      { separator: true, label: '' },
      { label: t('home.projects'), action: () => (location.href = '/') },
    ] },
    { label: t('menu.edit'), items: () => [
      { label: t('cad.undo'), shortcut: 'Ctrl+Z', action: () => void controller?.undo() },
      { label: t('cad.redo'), shortcut: 'Ctrl+Y', action: () => void controller?.redo() },
      { separator: true, label: '' }, { label: t('menu.selectAll'), shortcut: 'Ctrl+A', action: () => controller?.selectAll() },
      { label: t('modify.selectsimilar'), shortcut: 'SS', action: () => controller?.selectSimilar() },
    ] },
    { label: t('menu.view'), items: () => [
      { label: t('view.reset'), shortcut: 'Ctrl+R', action: () => view?.fitAll() },
      { label: t('view.top'), action: () => view?.setTopView() },
      { label: t('view.topLock'), checked: () => !!view?.topLocked, action: () => view?.setTopLock(!view.topLocked) },
      { separator: true, label: '' },
      { label: t('view.googleMaps'), shortcut: 'Ctrl+M', action: () => openGoogle('map') },
      { label: t('view.streetView'), shortcut: 'Ctrl+Shift+M', action: () => openGoogle('street') },
      { label: t('photos.here'), shortcut: 'Ctrl+I', action: () => void photos?.showHere(false) },
      { label: t('photos.spots'), checked: () => !!photos?.spotsShown, disabled: !photos?.available, action: () => photos?.setSpotsShown(!photos.spotsShown) },
      { separator: true, label: '' },
      { label: t('view.theme'), action: () => { applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'); syncTheme(); } },
      { label: t('view.fullscreen'), checked: () => !!document.fullscreenElement, action: () => fullscreenToggle() },
      { label: 'English', checked: () => getLang() === 'en', action: () => { setLang('en'); location.reload(); } },
      { label: 'Slovensky', checked: () => getLang() === 'sk', action: () => { setLang('sk'); location.reload(); } },
      { separator: true, label: '' },
      { label: t('view.classic'), checked: () => classic, action: () => void setClassicUi(!classic) },
      ...(classic ? [] : [{ label: t('view.tour'), action: () => startTour() }]),
      { label: t('view.toolbars'), submenu: () => toolbarItems() },
      { label: t('view.windows'), submenu: () => [
        ...panels.map((p) => ({ label: t(p.title), master: MASTER_PANELS.has(p.id), checked: () => !!dock.getPanel(p.id), keepOpen: true, action: () => togglePanel(p.id) })),
        { separator: true, label: '' },
        { label: t('view.layoutReset'), action: () => resetLayout() },
      ] },
      { label: t('clip.title'), checked: () => !!clip?.active, action: () => clip?.toggle() },
      { label: t('clip.reset'), disabled: !clip?.active, action: () => clip?.reset() },
      { label: t('clip.off'), disabled: !clip?.active, action: () => clip?.off() },
      ...(isMaster ? [{ label: t('area.show'), master: true, checked: () => !!blocks?.shown, action: () => toggleAreas() }] : []),
      ...(isMaster ? [{ label: t('history.byAuthor'), master: true, checked: () => byAuthor.on, action: () => toggleByAuthor() }] : []),
    ] },
    { label: t('menu.draw'), items: () => [
      ...DRAW_TOOLS.map((d) => ({ label: t(TOOL_KEYS[d.name]), shortcut: d.alias, checked: () => controller?.active === d.name, action: () => draw(d.name) })),
      ...(isMaster ? [{ separator: true, label: '' }, { label: t('cad.tool.area'), shortcut: 'AREA', master: true, checked: () => !!lasso?.on, action: () => drawArea() }] : []),
    ] },
    { label: t('menu.modify'), items: () => COMMANDS.flatMap((c) => [
      ...(['offset', 'break', 'addvertex'].includes(c) ? [{ separator: true, label: '' }] : []),
      { label: commandLabel(c), shortcut: COMMAND_ALIAS[c], checked: () => controller?.command === c, action: () => controller?.runCommand(c) }]) },
    { label: t('menu.calc'), items: () => (['volume', 'planarea', 'contour', 'comment'] as const).map((c) => (
      { label: commandLabel(c), shortcut: COMMAND_ALIAS[c], checked: () => controller?.command === c, action: () => controller?.runCommand(c) })) },
    // Point cloud (masters): add scans and cut or clean the cloud with the clipping box.
    ...(isMaster ? [{ label: t('menu.cloud'), master: true, items: () => [
      { label: t('scans.add') + '…', master: true, action: () => scans.openUpload() },
      { separator: true, label: '' },
      { label: t('clip.title'), master: true, checked: () => !!clip?.active, action: () => clip?.toggle() },
      { label: t('clip.reset'), master: true, disabled: clip?.active ? false : t('clip.needBox'), action: () => clip?.reset() },
      { separator: true, label: '' },
      { label: `${t('clip.keep')}…`, master: true, disabled: clip?.active ? false : t('clip.needBox'), action: () => cleanPoints?.('keep') },
      { label: `${t('clip.remove')}…`, danger: true, disabled: clip?.active ? false : t('clip.needBox'), action: () => cleanPoints?.('remove') },
      { label: t('poly.title'), master: true, checked: () => !!polyClean?.on, action: () => { lasso?.stop(); editor?.stop(); polyClean?.toggle(); } },
      { label: `${t('pending.apply')}…`, master: true, disabled: pending?.count ? false : t('pending.none'), action: () => pending?.apply() },
      { separator: true, label: '' },
      { label: `${t('area.screen')}…`, master: true, action: () => (location.href = `/project/${project.id}/areas`) },
    ] } as Menu] : []),
    { label: t('menu.project'), items: () => [
      ...(isMaster ? [{ label: `${t('area.screen')}…`, master: true, action: () => (location.href = `/project/${project.id}/areas`) }] : []),
      ...(area && isMaster ? [{ label: t('area.wholeProject'), action: () => (location.href = `/project/${project.id}`) }] : []),
      ...(!isMaster && areas.length > 1 ? areas.filter((a) => a.id !== area?.id).map((a) => ({ label: `${t('area.inArea')}: ${a.name}`, action: () => (location.href = `/project/${project.id}?area=${a.id}`) })) : []),
      ...(isMaster || areas.length > 1 ? [{ separator: true, label: '' }] : []),
      ...(isMaster ? [{ label: `${t('history.recent')}…`, master: true, action: async () => {
        const users = await api.users().catch(() => [] as User[]);
        openRecentChanges(project.id, users, historyCtx);
      } }] : []),
      ...(isMaster ? [{ label: t('home.users') + '…', master: true, action: () => openUsersDialog(user) }] : []),
      { separator: true, label: '' },
      { label: t('user.changePassword') + '…', action: () => openChangePassword() },
    ] },
  ];

  const dockEl = h('div', { class: 'dock dockview-theme-tracepoint' });
  // A shortened tab ("Nastavenia n…") shows its whole name on hover.
  dockEl.addEventListener('pointerover', (e) => {
    const c = (e.target as HTMLElement).closest?.<HTMLElement>('.dv-default-tab-content');
    if (c) c.title = c.scrollWidth > c.clientWidth ? (c.textContent ?? '') : '';
  });
  const saveLayout = () => {
    const layout = dock.toJSON();
    setPref(layoutPref, { version: LAYOUT_VERSION, layout });
    try { localStorage.setItem(layoutKey, JSON.stringify(layout)); } catch { /* storage full or blocked */ }
  };
  root.replaceChildren(h('div', { class: 'workspace' },
    topBar(user, [h('span', { class: 'crumb' },
      area ? h('a', { href: isMaster ? `/project/${project.id}` : '#' }, project.name) : h('strong', {}, project.name),
      ...(area ? [' / ', isMaster ? h('a', { href: `/project/${project.id}/areas` }, t('area.screen')) : '', isMaster ? ' / ' : '',
        h('strong', { class: 'area-crumb', style: `--area:${area.color}` }, area.name)] : [])), menuBar(menus)]),
    toolbar, h('div', { class: 'dock-area' }, dockEl), statusBar));

  // ---- dock ---------------------------------------------------------------------------------
  // Panels are docked beside the 3D view (dockview's grid, like VS Code): drag a panel's tab onto another panel to
  // tab it there, or onto an edge of a panel or of the window to split; dividers set the sizes; × closes a panel,
  // View → Windows brings it back. No floating boxes.
  const content: Record<string, () => HTMLElement> = {
    viewport: () => viewportEl,
    project: () => scans.element,
    layers: () => layersPanel.element,
    properties: () => propsPanel.element,
    display: () => display.element,
    cad: () => cadSettings.element,
    tool: () => toolPanel.element,
    command: () => commandPanel,
    areas: () => areasPanel.element,
    comments: () => commentsHost,
  };
  dock = createDockview(dockEl, {
    // Our own theme: without one dockview puts its dark default theme on the inner element, whose fixed colours
    // win over ours (panel headers stayed dark in light mode).
    theme: { name: 'tracepoint', className: 'dockview-theme-tracepoint' },
    createComponent: (o) => new Static(content[o.name]()),
    disableFloatingGroups: true,
  });
  // The 3D view is never a tab among panels: nothing drops into its middle (its edges split it, which is fine).
  dock.onWillShowOverlay((e) => {
    if (e.kind === 'content' && e.position === 'center' && e.group?.panels.some((p) => p.id === 'viewport')) e.preventDefault();
  });

  const SIDE_WIDTH = 300;
  const layoutKey = `tp-layout-v${LAYOUT_VERSION}-${user.id}${classic ? '' : '-simple'}`;
  const titleOf = (id: string) => t(PANELS.find((p) => p.id === id)!.title);
  /** Add a panel where it belongs: into an open panel of its default group, else as a new group in its column. */
  const placePanel = (id: string, inactive = false) => {
    const home = columnOf(id, isMaster, classic);
    if (!home) return;
    const mate = home.group.map((x) => dock.getPanel(x)).find(Boolean);
    if (mate) { dock.addPanel({ id, component: id, title: titleOf(id), inactive, position: { referencePanel: mate.id, direction: 'within' } }); return; }
    const column = defaultColumns(isMaster, classic)[home.side];
    // The nearest open panel of the same column (above or below this group), else beside the 3D view.
    const gi = column.findIndex((g) => g.includes(id));
    const above = column.slice(0, gi).reverse().flat().map((x) => dock.getPanel(x)).find(Boolean);
    const below = column.slice(gi + 1).flat().map((x) => dock.getPanel(x)).find(Boolean);
    const position = above ? { referencePanel: above.id, direction: 'below' as const }
      : below ? { referencePanel: below.id, direction: 'above' as const }
      : { referencePanel: 'viewport', direction: home.side };
    const panel = dock.addPanel({ id, component: id, title: titleOf(id), inactive, position });
    if (!above && !below) panel.group.api.setSize({ width: SIDE_WIDTH });
    return panel;
  };
  const defaultLayout = () => {
    dock.clear();
    dock.addPanel({ id: 'viewport', component: 'viewport', title: t('panel.viewport'), renderer: 'always' });
    dock.addPanel({ id: 'command', component: 'command', title: t('panel.command'), position: { referencePanel: 'viewport', direction: 'below' }, initialHeight: classic ? 110 : 50, ...(classic ? {} : { minimumHeight: 46 }) });
    const vp = dock.getPanel('viewport');
    if (vp) vp.group.header.hidden = true; // the 3D view is the canvas, not a tab
    const cols = defaultColumns(isMaster, classic);
    const closed = closedAtStart(classic);
    for (const side of ['left', 'right'] as const) {
      for (const g of cols[side]) g.filter((id) => !closed.includes(id)).forEach((id, k) => placePanel(id, k > 0));
    }
    // Column widths once both columns exist (adding the second one takes its room from its neighbours).
    for (const side of ['left', 'right'] as const) dock.getPanel(cols[side].flat().find((id) => dock.getPanel(id)) ?? '')?.group.api.setSize({ width: SIDE_WIDTH });
    // The upper group of a column a little smaller than the lower one (Properties, Project are short). Only where a
    // group is open below it: alone in its column, its height is the whole row's (the 3D view's) and the command
    // line would take the rest.
    for (const side of ['left', 'right'] as const) {
      const open = cols[side].filter((g) => g.some((id) => dock.getPanel(id)));
      if (open.length < 2) continue;
      const top = open[0].find((id) => dock.getPanel(id))!;
      dock.getPanel(top)?.group.api.setSize({ height: Math.round(dockEl.clientHeight * 0.38) });
    }
    // Simpler interface: the command line one low bar (the columns above take their share first).
    if (!classic) dock.getPanel('command')?.group.api.setSize({ height: 50 });
  };
  const restore = () => {
    try {
      // The layout follows the user (prefs.ts); a layout saved only in this browser is used once and moved over.
      const pref = getPref<{ version: number; layout: unknown }>(layoutPref);
      let layout = pref?.version === LAYOUT_VERSION ? pref.layout : null;
      if (!layout) {
        const local = localStorage.getItem(layoutKey);
        if (local) layout = JSON.parse(local);
      }
      // Older layouts (floating boxes) are not restored: the docked default replaces them, once.
      if (isLegacyLayout(layout)) return false;
      dock.fromJSON(layout as Parameters<typeof dock.fromJSON>[0]);
      const vp = dock.getPanel('viewport');
      if (!vp) return false;
      vp.group.header.hidden = true;
      // A saved layout keeps the titles in the language it was saved in: give them the current one.
      for (const p of PANELS) dock.getPanel(p.id)?.api.setTitle(t(p.title));
      vp.api.setTitle(t('panel.viewport'));
      if (!isMaster) for (const id of MASTER_PANELS) dock.getPanel(id)?.api.close();
      return true;
    } catch { return false; }
  };
  /** Simpler interface: the command line is one bar under the 3D view, without a tab (when it is alone there). */
  const compactCommand = () => {
    if (classic) return;
    const c = dock.getPanel('command');
    if (c && c.group.panels.length === 1) c.group.header.hidden = true;
  };
  if (!restore()) { defaultLayout(); saveLayout(); }
  compactCommand();
  // The first time in the simpler interface: a short tour (View → Show the tour again replays it).
  if (!classic && !getPref<boolean>('tour-done')) setTimeout(() => startTour(), 1200);
  dock.onDidLayoutChange(() => saveLayout());
  const resetLayout = () => {
    clearPref(layoutPref);
    try { localStorage.removeItem(layoutKey); } catch { /* ignore */ }
    defaultLayout();
    compactCommand();
    saveLayout();
    resetBars();
  };
  const togglePanel = (id: string) => {
    const existing = dock.getPanel(id);
    if (existing) { existing.api.close(); return; }
    if (panels.some((p) => p.id === id)) placePanel(id);
  };
  /** Bring a panel to the front, opening it when closed. */
  function showPanel(id: string) {
    const existing = dock.getPanel(id);
    if (existing) existing.api.setActive(); else togglePanel(id);
  }

  // ---- viewer + data ------------------------------------------------------------------------
  const syncTheme = () => { view?.setBackground(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'); cadRenderer?.refresh(); };
  try {
    view = await PointView.create(viewportEl, { origin: project.origin, onCursor: showCursor, smoothEdges: display.smoothEdges });
    view.onTopLock(syncTopLock);
    view.setDenseScans(project.denseScanIds ?? []);
    photos = createPhotoController(view, project.id, viewportEl);
    // A click on a photo ball goes there, except while a drawing tool or command wants the click.
    view.markerClicks = () => !controller?.active && !controller?.command;
    display.attach(view);
    clip = new ClipBoxTool(view);
    pending = deletionsController(view, project, isMaster, () => scans.scansById());
    parcelLayer = new ParcelLayer(view, project.id);
    const addDeletion = (b: CleanBody) => pending?.add(b) ?? Promise.resolve(false);
    const clipUi = clipOverlay(clip, view, project, () => scans.scansById(), addDeletion);
    cleanPoints = clipUi.clean;
    if (isMaster) {
      polyClean = polygonCleaner(view, project, () => scans.scansById(), addDeletion);
      polyClean.onChange(() => polyBtn?.classList.toggle('active', !!polyClean?.on));
      // Areas drawn in an area view would only snap to that one; the lasso always offers every other area.
      lasso = areaLasso(view, () => areas, newArea);
      lasso.onChange(() => areaBtn?.classList.toggle('active', !!lasso?.on));
      editor = areaEditor(view, () => areas, async (list) => {
        const saved = await api.shapeAreas(project.id, list);
        const byId = new Map(saved.map((a) => [a.id, a]));
        areas = areas.map((a) => byId.get(a.id) ?? a);
        blocks?.set(shownAreas());
        areasPanel.set(areas);
      });
    }
    viewportEl.append(clipUi.element, legend);
    // North arrow (bottom right): turns with the view.
    const needle = h('div', { class: 'north-needle' }, h('span', { class: 'north-n' }, t('view.north').slice(0, 1)));
    viewportEl.append(h('div', { class: 'north-arrow', title: t('view.north') }, needle));
    // Beside it: Google Maps, Street View (only near the ground), the photo spots on / off and the photo here.
    const svgButton = (svg: string, title: string, onClick: () => void) => {
      const b = h('button', { class: 'icon-btn', type: 'button', title, 'aria-label': title, onclick: onClick }) as HTMLButtonElement;
      b.innerHTML = svg;
      return b;
    };
    const streetBtn = svgButton(PEGMAN_SVG, `${t('view.streetView')} (Ctrl+Shift+M)`, () => openGoogle('street', false));
    const spotsBtn = svgButton(SPOTS_SVG, t('photos.spots'), () => photos?.setSpotsShown(!photos.spotsShown));
    // (No "photo here" button: a click on the photo spot does it; Ctrl+I and the menu still do.)
    spotsBtn.disabled = true;
    photos!.onChange(() => {
      const has = !!photos?.available;
      spotsBtn.disabled = !has;
      spotsBtn.title = has ? `${t('photos.spots')}: ${t(photos!.spotsShown ? 'aids.on' : 'aids.off')}` : t('photos.none');
      spotsBtn.classList.toggle('on', has && photos!.spotsShown);
    });
    viewportEl.append(h('div', { class: 'view-buttons' },
      svgButton(MAPS_SVG, `${t('view.googleMaps')} (Ctrl+M)`, () => openGoogle('map', false)), streetBtn, spotsBtn));
    // Bottom left of the 3D view: the symbol key (map symbol codes), in the same style as the buttons on the right.
    viewportEl.append(h('div', { class: 'view-buttons-left' }, symbolKeyButton()));
    let lastHeightCheck = 0;
    view.onFrame(() => {
      const now = performance.now();
      if (now - lastHeightCheck < 400) return;
      lastHeightCheck = now;
      const ok = streetViewAllowed(view!.heightAboveSurface());
      if (ok === !streetBtn.disabled) return;
      streetBtn.disabled = !ok;
      streetBtn.title = ok ? `${t('view.streetView')} (Ctrl+Shift+M)` : t('view.streetViewTooHigh').replace('{m}', String(STREET_VIEW_MAX_HEIGHT));
    });
    let lastNorth = NaN;
    view.onFrame(() => {
      const a = view!.northAngle();
      if (Math.abs(a - lastNorth) < 0.3) return;
      lastNorth = a;
      needle.style.transform = `rotate(${a.toFixed(1)}deg)`;
    });
    cadRenderer = new CadRenderer(view, cad);
    cadRenderer.setLineweights(aids.lwt);
    aids.onChange(() => cadRenderer?.setLineweights(aids.lwt));
    cadRenderer.setLabelParts(cadSettings.labelParts);
    cadRenderer.setLabelSize(cadSettings.labelTextSize);
    cadRenderer.setPointStyle(cadSettings.points);
    cadSettings.onPoints((p) => cadRenderer?.setPointStyle(p));
    cadSettings.onLabels((p, size) => { cadRenderer?.setLabelParts(p); cadRenderer?.setLabelSize(size); });
    cadRenderer.setMeasureParts(() => cadSettings.measureParts);
    quantity = new Quantity(view, project.id);
    comments = new Comments(view, project.id, user);
    commentsHost.append(comments.element);
    void comments.load();
    controller = new CadController(view, cad, cadRenderer, {
      log: cmdLog, input: cmdInput, pointCode: () => toolPanel.pointCode, vertexPoints: () => toolPanel.vertexPoints, measureParts: () => cadSettings.measureParts, cursorSize: () => cadSettings.cursorSize, aids, userId: user.id,
      onPoint: (n) => toolPanel.pointSaved(n),
      ...(isMaster ? {
        onArea: (corners: V3[]) => newArea(corners.map((p) => [p[0], p[1]] as P2)),
        drawArea: () => { polyClean?.off(); editor?.stop(); lasso?.start(); },
      } : {}),
      onSelection: (ids) => propsPanel.show(ids),
      onComment: (p) => void comments?.write(p),
      onQuantity: (kind, v, interval) => {
        if (kind !== 'contour') { void quantity?.run(kind, v); return; }
        const say = (m: string) => controller?.say(m);
        addContours({ view: view!, model: cad, projectId: project.id, outline: v, interval: interval ?? 0.5, say })
          .catch((e) => { say((e as Error).message); toast((e as Error).message, 'error'); });
      },
      onToolChange: (name) => {
        if (name) { lasso?.stop(); editor?.stop(); } // a drawing tool takes the clicks: no area lasso or editing
        toolPanel.setTool(name);
        for (const b of toolbar.querySelectorAll<HTMLElement>('[data-tool]')) b.classList.toggle('active', b.dataset.tool === name);
        // Tool settings hold the point code and, for lines and polylines, "points at vertices".
        if (name && name !== 'circle') showPanel('tool');
      },
    });
    if (isMaster) {
      blocks = new AreaBlocks(view);
      blocks.setVisible(getPref<boolean>('show-areas') ?? true);
      blocks.setHidden(areasPanel.hiddenIds);
      blocks.set(shownAreas());
    }
    syncAreaToggle();
    controller.onPointerTool((p) => { for (const [k, b] of pointerBtns) b.classList.toggle('active', k === p); });
    syncTheme();
  } catch (err) {
    viewportEl.append(h('div', { class: 'viewport-error' }, (err as Error).message));
  }
  if (area) {
    // An area view: the scans touching the area, everything outside its outline hidden (and never picked).
    view?.setAreaFilter(area.polygon);
    scans.setOnly((s) => scanTouchesArea(s, area.polygon));
    const box = areaExtent(area.polygon, area.minZ, area.maxZ);
    // Reset view (Ctrl+R) frames the area, not the whole scans around it.
    view?.setHome(box.min, box.max);
    const n = await scans.load({ fit: false });
    view?.fitExtent(box.min, box.max);
    if (!n) toast(t('area.noScans'), 'info', 7000);
  } else {
    await scans.load();
    const zs = [...scans.scansById().values()].filter((s) => s.min && s.max);
    if (zs.length) blocks?.setDefaultHeights(Math.min(...zs.map((s) => s.min![2])), Math.max(...zs.map((s) => s.max![2])));
  }
  const reloadAreas = async () => {
    areas = await api.areas(project.id).catch(() => areas);
    blocks?.set(shownAreas());
    areasPanel.set(areas);
    editor?.refresh();
    if (!area) return;
    const now = areas.find((a) => a.id === area.id);
    // The area was deleted or given to someone else: back to the project.
    if (!now) { location.href = `/project/${project.id}`; return; }
    const reshaped = JSON.stringify(now.polygon) !== JSON.stringify(area.polygon);
    Object.assign(area, now);
    if (reshaped) {
      // A master changed its outline: the filter, the scans shown and Reset view follow.
      view?.setAreaFilter(area.polygon);
      scans.setOnly((s) => scanTouchesArea(s, area.polygon));
      const box = areaExtent(area.polygon, area.minZ, area.maxZ);
      view?.setHome(box.min, box.max);
      // Whole-project drawing shows by where it lies: what the new outline touches may differ.
      void cad.reloadEntities();
    }
    // A scan touching it was added, rebuilt or deleted (or the outline now touches others).
    await scans.sync();
  };
  /** In an area view, objects of other areas (masters get all of them live) stay out. */
  const belongs = (e: Entity) => !area || showsInArea(area, e);

  /**
   * Google Maps (or Street View) at the spot in view, in one window of its own: the next time it moves that same
   * window, so it can stay on a second monitor.
   */
  const openGoogle = (kind: 'map' | 'street', atPointer = true) => {
    if (!view) return;
    if (kind === 'street' && !streetViewAllowed(view.heightAboveSurface())) {
      toast(t('view.streetViewTooHigh').replace('{m}', String(STREET_VIEW_MAX_HEIGHT)));
      return;
    }
    const { position, heading } = view.lookTarget({ atPointer });
    let at = position, look = heading;
    // Street View has pictures only along roads: stand where the scanner went, looking at the spot.
    const road = kind === 'street' ? photos?.nearestCapture(position) : null;
    if (road && Math.hypot(position[0] - road[0], position[1] - road[1]) > 1) {
      at = road;
      look = ((Math.atan2(position[0] - road[0], position[1] - road[1]) * 180) / Math.PI + 360) % 360;
    }
    const [lat, lon] = sjtskToWgs84(at[0], at[1]);
    const bearing = gridBearingToTrue(at[0], at[1], look);
    void showInMapWindow(kind === 'map'
      ? { embed: mapsEmbedUrl(lat, lon), full: mapsUrl(lat, lon), label: t('view.googleMaps'), linkText: t('view.openInGoogle') }
      : { embed: streetViewEmbedUrl(lat, lon, bearing), full: streetViewUrl(lat, lon, bearing), label: t('view.streetView'), linkText: t('view.openInGoogle') },
    ).then((ok) => { if (!ok) toast(t('view.googleBlocked'), 'error', 9000); });
  };

  addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.ctrlKey && e.key.toLowerCase() === 'r') { e.preventDefault(); view?.fitAll(); }
    if (e.ctrlKey && e.key.toLowerCase() === 'm') { e.preventDefault(); openGoogle(e.shiftKey ? 'street' : 'map'); }
    if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'i') { e.preventDefault(); void photos?.showHere(); }
  });

  observeTraffic();
  setInterval(() => {
    const r = traffic.rates();
    const tot = traffic.totals();
    trafficEl.textContent = `↓ ${fmtRate(r.down)} ↑ ${fmtRate(r.up)}`;
    trafficEl.title = `${t('status.trafficTotal')}: ↓ ${fmtBytes(tot.down)} ↑ ${fmtBytes(tot.up)}`;
    trafficEl.classList.toggle('busy', r.down + r.up > 50_000);
  }, 1000);

  const live = connectLive((online) => {
    liveState.textContent = online ? t('status.connected') : t('status.offline');
    liveState.classList.toggle('online', online);
  });
  live.on((msg) => {
    if (msg.projectId !== undefined && msg.projectId !== project.id) return;
    if (msg.type === 'scan' || msg.type === 'scan-status') {
      scans.refreshScan(Number((msg.scan as { id: number } | undefined)?.id ?? msg.scanId));
      void pending?.refresh(); // Apply finished: its deletions are in the scan now
      void parcelLayer?.refresh(); // a new or rebuilt scan may reach other parcels
    }
    else if (msg.type === 'scan-log') scans.setProgress(Number(msg.scanId), String(msg.line));
    else if (msg.type === 'scan-deleted') { scans.removeScan(Number(msg.scanId)); void pending?.refresh(); void parcelLayer?.refresh(); }
    else if (msg.type === 'deletions') void pending?.refresh();
    else if (msg.type === 'layer' && msg.projectId === project.id) cad.upsertLayer(msg.layer as Layer);
    else if (msg.type === 'layer-deleted' && msg.projectId === project.id) cad.removeLayer(Number(msg.layerId));
    else if (msg.type === 'entity' && msg.projectId === project.id) {
      const e = msg.entity as Entity;
      if (belongs(e)) cad.upsertEntity(e); else if (cad.entities.has(e.id)) cad.removeEntity(e.id);
    }
    else if ((msg.type === 'area-changed' || msg.type === 'area-deleted') && msg.projectId === project.id) void reloadAreas();
    else if (msg.type === 'entity-deleted' && msg.projectId === project.id) cad.removeEntity(Number(msg.entityId));
    else if (msg.type === 'entities-reload' && msg.projectId === project.id) void cad.reloadEntities();
    else if (msg.type === 'comment' && msg.projectId === project.id) comments?.upsert(msg.comment as PinnedComment);
    else if (msg.type === 'comment-deleted' && msg.projectId === project.id) comments?.remove(Number(msg.commentId));
    else if (msg.type === 'scan-clean-failed') toast(`${t('scans.cleanFailed')}: ${String(msg.error ?? '')}`, 'error', 9000);
  });
}
