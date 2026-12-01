// The layer table's rules (like AutoCAD's Layer Properties Manager): sorting by a column, and which columns fit a
// narrow panel. Only type imports: tested with node --test.
import type { Layer } from './api';

export type LayerColumn = 'name' | 'on' | 'lock' | 'color' | 'linetype' | 'lineweight' | 'description';
export interface LayerState { on(id: number): boolean; locked(id: number): boolean }

const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Sorted copy. Layer 0 stays first (as in AutoCAD); ties go by name, A → Z; an empty description sorts after
 * the filled ones either way.
 */
export function sortLayers(layers: readonly Layer[], key: LayerColumn, dir: 1 | -1, state: LayerState): Layer[] {
  const value = (l: Layer): number | string => {
    switch (key) {
      case 'on': return state.on(l.id) ? 1 : 0;
      case 'lock': return state.locked(l.id) ? 1 : 0;
      case 'color': return l.trueColor != null ? 1000 + l.trueColor : l.color;
      case 'lineweight': return l.lineweight;
      case 'linetype': return l.linetype;
      case 'description': return l.description;
      default: return l.name;
    }
  };
  const cmp = (a: Layer, b: Layer) => {
    const zero = Number(b.name === '0') - Number(a.name === '0');
    if (zero) return zero;
    const va = value(a), vb = value(b);
    if (key === 'description' && (va === '') !== (vb === '')) return va === '' ? 1 : -1;
    const c = typeof va === 'number' ? va - (vb as number) : natural.compare(va, vb as string);
    return c ? c * dir : natural.compare(a.name, b.name);
  };
  return [...layers].sort(cmp);
}

/** Columns that fit: Description goes first below 560 px, then Lineweight below 440, Linetype below 360. */
export function visibleColumns(widthPx: number): LayerColumn[] {
  const cols: LayerColumn[] = ['name', 'on', 'lock', 'color'];
  if (widthPx >= 360) cols.push('linetype');
  if (widthPx >= 440) cols.push('lineweight');
  if (widthPx >= 560) cols.push('description');
  return cols;
}
