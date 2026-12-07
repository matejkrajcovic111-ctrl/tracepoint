// Point cloud display settings: what the Display panel edits and the 3D view applies. Pure, no DOM or WebGL,
// so it is unit-tested. Saved per user in the browser (a viewing preference, not project data).

export type Shape = 'square' | 'round' | 'paraboloid';
export type SizeMode = 'adaptive' | 'fixed';

export type ColorMode = 'rgb' | 'height' | 'intensity' | 'classification' | 'scan' | 'time';
export type HeightFrom = 'sea' | 'ground';
/**
 * The background, chosen to make points stand out (not for looks): plain tones keep point colours true, the dark
 * gradient shows up from down. 'theme': black in the dark theme, white in the light.
 */
export type Sky = 'theme' | 'black' | 'darkgrey' | 'grey' | 'white' | 'gradient';

export interface DisplaySettings {
  shape: Shape;
  /** Point size: pixels in fixed mode, a factor of the octree spacing in adaptive mode. */
  size: number;
  sizeMode: SizeMode;
  /** Point budget in millions of points. */
  budget: number;
  /** Detail further away: ×1 is the library's default level of detail, ×2 loads twice-as-small nodes. */
  detail: number;
  /** Denser display: filler points between neighbouring points, for the eye only (never snapped to). */
  denseView: boolean;
  edl: boolean;
  edlStrength: number;
  edlRadius: number;
  color: ColorMode;
  /** -1 (dimmer) … 0 … +1 (brighter); lifts dark surfaces most. */
  brightness: number;
  /** Classes not drawn in the classification colour mode. */
  hiddenClasses: number[];
  /** Height mode: the colour ramp repeats every this many metres (0 = one ramp over the whole height). */
  heightBand: number;
  /** Height mode: from sea level, or above the scan's ground surface. */
  heightFrom: HeightFrom;
  sky: Sky;
  /** Cadastre parcels (C-KN) around the clouds, laid on the ground. */
  parcels: boolean;
  /** How far around the scans the parcels reach (metres, PARCEL_RANGES). */
  parcelRange: ParcelRange;
  /** Shading by the points' normals, like 3Dsurvey (scans that have normals). */
  shading: boolean;
  /** How much a surface turning away from the view darkens (3Dsurvey's shade factor), 0…1. */
  shadeStrength: number;
  /** Multisampling: smooth edges of lines and points, as in 3Dsurvey (taking effect when the view is created). */
  smoothEdges: boolean;
}

export const SHAPES: Shape[] = ['square', 'round', 'paraboloid'];
export const SIZE_MODES: SizeMode[] = ['adaptive', 'fixed'];
export const COLOR_MODES: ColorMode[] = ['rgb', 'height', 'intensity', 'classification', 'scan', 'time'];
export const HEIGHT_BANDS = [0, 0.1, 0.25, 0.5, 1, 2] as const;
/** Parcel range choices (metres around the scans); the server accepts 30–500. */
export const PARCEL_RANGES = [30, 100, 250, 500] as const;
export type ParcelRange = typeof PARCEL_RANGES[number];
export const HEIGHT_FROM: HeightFrom[] = ['sea', 'ground'];
export const SKIES: Sky[] = ['theme', 'black', 'darkgrey', 'grey', 'white', 'gradient'];
export const BUDGET_RANGE = { min: 1, max: 30, step: 1 } as const;
export const DETAIL_RANGE = { min: 0.5, max: 4, step: 0.25 } as const;
export const SIZE_RANGE = { min: 0.5, max: 6, step: 0.25 } as const;
export const SHADE_RANGE = { min: 0, max: 1, step: 0.05 } as const;
export const EDL_STRENGTH_RANGE = { min: 0, max: 2, step: 0.05 } as const;
export const EDL_RADIUS_RANGE = { min: 0.5, max: 4, step: 0.1 } as const;
export const BRIGHTNESS_RANGE = { min: -1, max: 1, step: 0.05 } as const;

export const DEFAULT_DISPLAY: Readonly<DisplaySettings> = Object.freeze({
  shape: 'round',
  size: 1,
  sizeMode: 'adaptive',
  budget: 4,
  detail: 1,
  denseView: true,
  edl: true,
  edlStrength: 0.4,
  edlRadius: 1.4,
  color: 'rgb',
  brightness: 0,
  hiddenClasses: [],
  heightBand: 0,
  heightFrom: 'sea',
  sky: 'theme',
  parcels: false,
  parcelRange: 100,
  smoothEdges: true,
  shading: true,
  shadeStrength: 0.8,
});

const clamp = (v: unknown, r: { min: number; max: number }, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(r.max, Math.max(r.min, v)) : fallback;
const oneOf = <T>(v: unknown, list: readonly T[], fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);

/** Saved settings (possibly old, partial or tampered with) → valid settings, defaults where needed. */
export function normalizeDisplay(raw: unknown): DisplaySettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_DISPLAY;
  return {
    shape: oneOf(r.shape, SHAPES, d.shape),
    size: clamp(r.size, SIZE_RANGE, d.size),
    sizeMode: oneOf(r.sizeMode, SIZE_MODES, d.sizeMode),
    budget: Math.round(clamp(r.budget, BUDGET_RANGE, d.budget)),
    detail: clamp(r.detail, DETAIL_RANGE, d.detail),
    denseView: typeof r.denseView === 'boolean' ? r.denseView : d.denseView,
    edl: typeof r.edl === 'boolean' ? r.edl : d.edl,
    edlStrength: clamp(r.edlStrength, EDL_STRENGTH_RANGE, d.edlStrength),
    edlRadius: clamp(r.edlRadius, EDL_RADIUS_RANGE, d.edlRadius),
    color: oneOf(r.color, COLOR_MODES, d.color),
    brightness: clamp(r.brightness, BRIGHTNESS_RANGE, d.brightness),
    hiddenClasses: Array.isArray(r.hiddenClasses)
      ? [...new Set(r.hiddenClasses.filter((c): c is number => Number.isInteger(c) && (c as number) >= 0 && (c as number) <= 31))] : [],
    heightBand: oneOf(r.heightBand, HEIGHT_BANDS as readonly number[], d.heightBand),
    heightFrom: oneOf(r.heightFrom, HEIGHT_FROM, d.heightFrom),
    sky: oneOf(r.sky, SKIES, d.sky),
    parcels: typeof r.parcels === 'boolean' ? r.parcels : d.parcels,
    parcelRange: oneOf(r.parcelRange, PARCEL_RANGES as readonly number[], d.parcelRange) as ParcelRange,
    smoothEdges: typeof r.smoothEdges === 'boolean' ? r.smoothEdges : d.smoothEdges,
    shading: typeof r.shading === 'boolean' ? r.shading : d.shading,
    shadeStrength: clamp(r.shadeStrength, SHADE_RANGE, d.shadeStrength),
  };
}

/** Detail slider → the octree's minimum node size on screen (px) before it is refined; the library default is 50. */
export function detailToNodePixels(detail: number): number {
  return 50 / detail;
}

/** One attribute of a scan as PotreeConverter describes it in metadata.json. */
export interface AttrInfo { name: string; min: number[]; max: number[] }

const varies = (a: AttrInfo | undefined) => !!a && a.min.some((v, i) => v !== a.max[i]);

/** The hidden classes as the point shader's bit mask (shaderfix.ts tpClassHide: bit n = class n hidden). */
export function classMask(hidden: readonly number[]): number {
  let m = 0;
  for (const c of hidden) if (Number.isInteger(c) && c >= 0 && c <= 31) m |= 1 << c;
  return m;
}

/**
 * The hidden classes for one scan's shader (classMask). Only a scan whose classes vary has them hidden: a
 * scan never classified is all class 0 ("Never classified") and must not vanish when that class is unticked.
 */
export function scanClassMask(attrs: AttrInfo[], hidden: readonly number[]): number {
  return varies(attrs.find((a) => a.name === 'classification')) ? classMask(hidden) : 0;
}

/** Whether a scan has per-point normals (NormalX/Y/Z, which potree-core joins into the shader's `normal`). */
export function hasNormals(attrs: AttrInfo[]): boolean {
  return ['NormalX', 'NormalY', 'NormalZ'].every((n) => attrs.some((a) => a.name === n));
}

const ATTRIBUTE_OF: Partial<Record<ColorMode, string>> = { rgb: 'rgb', intensity: 'intensity', classification: 'classification', time: 'gps-time' };

/**
 * Colour modes the scans can show. Height always works (it uses the position), scan colours whenever there is a
 * scan; the others need the attribute in at least one scan *with varying values*, e.g. classification that is 0
 * everywhere is not offered.
 */
export function availableColorModes(scans: AttrInfo[][]): ColorMode[] {
  const has = (name: string) => scans.some((attrs) => varies(attrs.find((a) => a.name === name)));
  return COLOR_MODES.filter((m) => m === 'height' || (m === 'scan' ? scans.length > 0 : has(ATTRIBUTE_OF[m] ?? m)));
}

/** Scan colours, by scan order: distinct at a glance on black and white, then repeating. */
export const SCAN_PALETTE: readonly (readonly [number, number, number])[] = [
  [0.90, 0.30, 0.24], [0.20, 0.60, 0.86], [0.96, 0.77, 0.06], [0.18, 0.80, 0.44], [0.61, 0.35, 0.71],
  [0.95, 0.50, 0.13], [0.10, 0.74, 0.74], [0.91, 0.40, 0.67], [0.55, 0.76, 0.29], [0.60, 0.60, 0.60],
];

export function scanColor(index: number): [number, number, number] {
  const c = SCAN_PALETTE[((index % SCAN_PALETTE.length) + SCAN_PALETTE.length) % SCAN_PALETTE.length];
  return [c[0], c[1], c[2]];
}

/** The mode actually shown: the chosen one if available, else RGB, else height. */
export function effectiveColorMode(chosen: ColorMode, available: ColorMode[]): ColorMode {
  if (available.includes(chosen)) return chosen;
  return available.includes('rgb') ? 'rgb' : 'height';
}

/** Value range of one attribute over all scans that have it, or null. */
export function attributeRange(scans: AttrInfo[][], name: string): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (const attrs of scans) {
    const a = attrs.find((x) => x.name === name);
    if (!a) continue;
    lo = Math.min(lo, ...a.min);
    hi = Math.max(hi, ...a.max);
  }
  return lo <= hi ? [lo, hi] : null;
}

/**
 * Brightness slider → shader values: colour' = clamp(colour^gamma + offset). A gamma below 1 lifts dark colours
 * much more than light ones (dark asphalt and the valve covers in it show up, white lines don't burn out); the small
 * offset also lifts the very darkest points. 0 changes nothing.
 */
export function brightnessToShader(b: number): { gamma: number; offset: number } {
  const v = Math.max(-1, Math.min(1, b));
  return { gamma: Math.pow(2, -1.6 * v), offset: 0.05 * v };
}
