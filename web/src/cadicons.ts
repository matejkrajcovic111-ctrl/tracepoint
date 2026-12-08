// tracepoint's own toolbar icons, in lucide's format (24 × 24 box) so `icon()` draws them like any other.
// One style for all: thin neutral outlines (currentColor) and one colour per meaning, like QGIS and AutoCAD:
//   blue   – the geometry being drawn (ic-geo)     orange – vertices and grips (ic-node)
//   red    – what is removed (ic-cut)              yellow – selection, the ruler (ic-sel, ic-yellow)
//   green  – work areas (ic-green)                 glass  – see-through faces (ic-glass)
// The colours are CSS variables (app.css, "toolbar icons"), so the light theme gets its own shades.
import type { IconNode } from 'lucide';

const W = { 'stroke-width': '1.6', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
/** A square grip (vertex) centred on x, y. */
const node = (x: number, y: number, s = 4.4): IconNode[number] =>
  ['rect', { x: String(x - s / 2), y: String(y - s / 2), width: String(s), height: String(s), class: 'ic-node', 'stroke-width': '1' }];

/** Select: an arrow over a dashed selection window. */
export const SelectIcon: IconNode = [
  ['rect', { x: '2.5', y: '2.5', width: '13', height: '10', class: 'ic-sel', 'stroke-dasharray': '2.2 2', ...W, 'stroke-width': '1.4' }],
  ['path', { d: 'M10 9.5l10.5 4.2-4.4 1.5 3.6 4.7-1.9 1.4-3.6-4.7-2.4 3.8z', class: 'ic-solid', ...W, 'stroke-width': '1.1' }],
];

/** Pan: a move cross. */
export const PanIcon: IconNode = [
  ['path', { d: 'M12 3v18M3 12h18', ...W }],
  ['path', { d: 'M9 5.5l3-3 3 3M9 18.5l3 3 3-3M5.5 9l-3 3 3 3M18.5 9l3 3-3 3', ...W }],
];

/** A CAD point: an orange dot in a small cross (a point marker). */
export const PointIcon: IconNode = [
  ['path', { d: 'M12 2v5.5M12 16.5V22M2 12h5.5M16.5 12H22', ...W }],
  ['circle', { cx: '12', cy: '12', r: '3.4', class: 'ic-node', 'stroke-width': '1' }],
];

export const PolylineIcon: IconNode = [
  ['path', { d: 'M3.5 18.5L9 7l6 10 5.5-11.5', class: 'ic-geo', ...W, 'stroke-width': '2' }],
  node(3.5, 18.5, 4), node(9, 7, 4), node(15, 17, 4), node(20.5, 5.5, 4),
];

export const CircleIcon: IconNode = [
  ['circle', { cx: '12', cy: '12', r: '8.5', class: 'ic-geo', ...W, 'stroke-width': '2' }],
  ['path', { d: 'M12 12l6-6', ...W, 'stroke-width': '1.3', 'stroke-dasharray': '1.8 1.6' }],
  node(12, 12, 4),
];

/** Intersection: two lines, one ending short (dashed extension), and the point where they cross. */
export const IntersectionIcon: IconNode = [
  ['path', { d: 'M3 20L21 6', class: 'ic-geo', ...W, 'stroke-width': '2' }],
  ['path', { d: 'M5 4l5.5 6.5', class: 'ic-geo', ...W, 'stroke-width': '2' }],
  ['path', { d: 'M10.5 10.5l3 3.5', ...W, 'stroke-width': '1.3', 'stroke-dasharray': '1.8 1.6' }],
  ['circle', { cx: '14.1', cy: '12.9', r: '2.6', class: 'ic-node', 'stroke-width': '1' }],
];

/** Trim: the part beyond the cutting edge goes (red, dashed). */
export const TrimIcon: IconNode = [
  ['path', { d: 'M10 3v18', ...W }],
  ['path', { d: 'M2.5 12h7.5', class: 'ic-geo', ...W, 'stroke-width': '2' }],
  ['path', { d: 'M12 12h9.5', class: 'ic-cut', ...W, 'stroke-width': '2', 'stroke-dasharray': '2 1.8' }],
];

/** Extend: the line grows (dashed) up to the boundary. */
export const ExtendIcon: IconNode = [
  ['path', { d: 'M20.5 3v18', ...W }],
  ['path', { d: 'M3 12h8', class: 'ic-geo', ...W, 'stroke-width': '2' }],
  ['path', { d: 'M11 12h7', class: 'ic-geo', ...W, 'stroke-width': '1.6', 'stroke-dasharray': '1.6 1.8' }],
  ['path', { d: 'M15 9l3 3-3 3', class: 'ic-geo', ...W }],
];

/** Break: a gap in a line, with its two new end points. */
export const BreakIcon: IconNode = [
  ['path', { d: 'M2.5 12h5M16.5 12h5', class: 'ic-geo', ...W, 'stroke-width': '2' }],
  ['path', { d: 'M10.5 17l3-10', ...W, 'stroke-width': '1.2', opacity: '0.7' }],
  node(8.5, 12, 3.8), node(15.5, 12, 3.8),
];

/** Match properties: the target takes the source's layer. */
export const MatchPropIcon: IconNode = [
  ['rect', { x: '3', y: '3', width: '8', height: '8', class: 'ic-geo-fill', ...W, 'stroke-width': '1.2' }],
  ['path', { d: 'M7 11.5v6h5.5', ...W, 'stroke-width': '1.4' }],
  ['path', { d: 'M10.5 15.5l2 2-2 2', ...W, 'stroke-width': '1.4' }],
  ['rect', { x: '14', y: '13', width: '7.5', height: '7.5', class: 'ic-geo ic-glass', ...W, 'stroke-width': '1.4', 'stroke-dasharray': '2 1.5' }],
];

/** Measure distance: a yellow ruler. */
export const DistanceIcon: IconNode = [
  ['path', { d: 'M2.5 16.5L16.5 2.5l5 5-14 14z', class: 'ic-yellow', ...W, 'stroke-width': '1.3' }],
  ['path', { d: 'M6 13l2.4 2.4M8.5 10.5l1.4 1.4M11 8l2.4 2.4M13.5 5.5l1.4 1.4', ...W, 'stroke-width': '1.2' }],
];

/** Layers: a stack of coloured sheets. */
export const LayersIcon: IconNode = [
  ['path', { d: 'M12 13.5l9.5 4.2L12 22l-9.5-4.3z', class: 'ic-green', ...W, 'stroke-width': '1.2' }],
  ['path', { d: 'M12 8.2l9.5 4.3-9.5 4.3-9.5-4.3z', class: 'ic-geo-fill', ...W, 'stroke-width': '1.2' }],
  ['path', { d: 'M12 2.5l9.5 4.3-9.5 4.3-9.5-4.3z', class: 'ic-yellow', ...W, 'stroke-width': '1.2' }],
];

/** Clipping box: a see-through box. */
export const ClipBoxIcon: IconNode = [
  ['path', { d: 'M4 7.5v9l8 4.5v-9z', class: 'ic-geo ic-glass2', ...W, 'stroke-width': '1.4' }],
  ['path', { d: 'M20 7.5v9l-8 4.5v-9z', class: 'ic-geo ic-glass', ...W, 'stroke-width': '1.4' }],
  ['path', { d: 'M12 3l8 4.5-8 4.5-8-4.5z', class: 'ic-geo ic-glass', ...W, 'stroke-width': '1.4' }],
];

/** Polygon cleaning: points inside a dashed red polygon are removed (or kept). */
export const PolyCleanIcon: IconNode = [
  ['path', { d: 'M4 6.5l9-3.5 8 7-4 10.5-11.5-2z', class: 'ic-cut ic-cut-glass', ...W, 'stroke-width': '1.5', 'stroke-dasharray': '2.2 1.8' }],
  ...([[10, 9], [14.5, 11.5], [9, 14], [13, 16]] as const).map(([x, y]): IconNode[number] =>
    ['circle', { cx: String(x), cy: String(y), r: '1.2', class: 'ic-solid', stroke: 'none' }]),
];

/** View from above (plan), locked: a frame with a north needle. */
export const TopViewIcon: IconNode = [
  ['rect', { x: '3', y: '3', width: '18', height: '18', rx: '1', ...W, 'stroke-width': '1.5' }],
  ['path', { d: 'M12 5.5l3 6.5H9z', class: 'ic-red', stroke: 'none' }],
  ['path', { d: 'M12 18.5l3-6.5H9z', class: 'ic-solid', stroke: 'none', opacity: '0.55' }],
];

/** Work area: a green parcel with its corners. */
export const AreaIcon: IconNode = [
  ['path', { d: 'M3.5 7.5l8-4.5 9 5.5-2 11.5-11 1.5z', class: 'ic-green-glass ic-green-line', ...W, 'stroke-width': '1.5' }],
  node(3.5, 7.5, 3.6), node(11.5, 3, 3.6), node(20.5, 8.5, 3.6), node(18.5, 20, 3.6), node(7.5, 21.5, 3.6),
];

const EYE = 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z';
/** Work areas shown in the 3D view. */
export const AreasShownIcon: IconNode = [
  ['path', { d: EYE, ...W }],
  ['circle', { cx: '12', cy: '12', r: '3.4', class: 'ic-green', 'stroke-width': '1.2' }],
];
/** Work areas hidden. */
export const AreasHiddenIcon: IconNode = [
  ['path', { d: EYE, ...W, opacity: '0.55' }],
  ['circle', { cx: '12', cy: '12', r: '3.4', ...W, 'stroke-width': '1.2', opacity: '0.55' }],
  ['path', { d: 'M3.5 3.5l17 17', class: 'ic-cut', ...W, 'stroke-width': '2' }],
];

/** Volume: a pile on a dashed base outline. */
export const VolumeIcon: IconNode = [
  ['path', { d: 'M3 17.5l9-12 9 12z', class: 'ic-green-glass ic-green-line', ...W, 'stroke-width': '1.4' }],
  ['path', { d: 'M2 20.5h20', ...W, 'stroke-width': '1.3', 'stroke-dasharray': '2 1.5' }],
];

/** Area: a filled outline. */
export const PlanAreaIcon: IconNode = [
  ['path', { d: 'M3.5 6l7-3 10 4-1.5 12-12 2z', class: 'ic-geo-fill', ...W, 'stroke-width': '1.4' }],
  ['path', { d: 'M8 11.5h7M8 14.5h5', ...W, 'stroke-width': '1.2' }],
];

/** Contours: nested brown lines. */
export const ContourIcon: IconNode = [
  ['path', { d: 'M3 18c3-1 4-5 9-5s6 4 9 5', class: 'ic-orange', ...W, 'stroke-width': '1.4' }],
  ['path', { d: 'M6 13c2-2 3-5 6-5s4 3 6 5', ...W, 'stroke-width': '1.3' }],
  ['path', { d: 'M9.5 8.5c1-1.5 1.5-3 2.5-3s1.5 1.5 2.5 3', ...W, 'stroke-width': '1.2' }],
];

/** Comment: a speech bubble. */
export const CommentIcon: IconNode = [
  ['path', { d: 'M4 5h16v11H10l-4 4v-4H4z', ...W, 'stroke-width': '1.4' }],
  ['path', { d: 'M8 9.5h8M8 12.5h5', class: 'ic-orange', ...W, 'stroke-width': '1.4' }],
];
