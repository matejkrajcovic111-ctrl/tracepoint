// Backgrounds for the 3D view, chosen to make points stand out: plain tones, and one dark gradient (a colour per
// elevation, -90° straight down … 90° straight up, drawn into an equirectangular picture the view uses as its
// background, so it turns with the view). The gradient's picture varies only from top to bottom: drawn tall and
// smooth, never blocky.
import type { Sky } from './display';

type RGB = [number, number, number];
/** Elevation (degrees) → colour, in rising order. */
const STOPS: Record<Exclude<Sky, 'theme'>, [number, RGB][]> = {
  black: [[-90, [0, 0, 0]], [90, [0, 0, 0]]],
  darkgrey: [[-90, [38, 40, 44]], [90, [38, 40, 44]]],
  grey: [[-90, [96, 99, 104]], [90, [96, 99, 104]]],
  white: [[-90, [255, 255, 255]], [90, [255, 255, 255]]],
  gradient: [[-90, [8, 9, 12]], [0, [24, 28, 36]], [90, [42, 52, 72]]],
};

/** The sky to draw: 'theme' follows the page's light / dark theme. */
export function skyFor(sky: Sky, theme: 'dark' | 'light'): Exclude<Sky, 'theme'> {
  return sky === 'theme' ? (theme === 'light' ? 'white' : 'black') : sky;
}

/** The colour at an elevation (degrees), blended between the stops. */
export function skyColorAt(sky: Exclude<Sky, 'theme'>, elevation: number): RGB {
  const st = STOPS[sky];
  if (elevation <= st[0][0]) return [...st[0][1]];
  for (let i = 1; i < st.length; i++) {
    const [e1, c1] = st[i];
    if (elevation <= e1) {
      const [e0, c0] = st[i - 1];
      const k = (elevation - e0) / (e1 - e0);
      return [0, 1, 2].map((j) => Math.round(c0[j] + (c1[j] - c0[j]) * k)) as RGB;
    }
  }
  return [...st[st.length - 1][1]];
}

/** One colour everywhere: no picture needed. */
export const plainSky = (sky: Exclude<Sky, 'theme'>) => sky !== 'gradient';

/** The equirectangular picture of a sky (top row straight up). */
export function skyCanvas(sky: Exclude<Sky, 'theme'>, width = 4, height = 2048): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  const g = c.getContext('2d')!;
  for (let y = 0; y < height; y++) {
    const [r, gr, b] = skyColorAt(sky, 90 - ((y + 0.5) / height) * 180);
    g.fillStyle = `rgb(${r},${gr},${b})`;
    g.fillRect(0, y, width, 1);
  }
  return c;
}
