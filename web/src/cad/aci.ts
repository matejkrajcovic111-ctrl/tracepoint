// AutoCAD Colour Index (ACI) 1–255 → '#rrggbb'. Import-free (tested with node --test).
// 1–9 are fixed; 10–249 are 24 hues of 15° in 10 shades (even = full saturation, odd = half; brightness 100, 80,
// 60, 50, 30 %); 250–255 are greys.

const FIXED = ['', 'ff0000', 'ffff00', '00ff00', '00ffff', '0000ff', 'ff00ff', 'ffffff', '808080', 'c0c0c0'];
const GREYS = ['333333', '505050', '696969', '828282', 'bebebe', 'ffffff'];
const VALUES = [1, 0.8, 0.6, 0.5, 0.3];

const hex2 = (x: number) => Math.floor(x * 255 + 1e-9).toString(16).padStart(2, '0');

function hsv(hue: number, s: number, v: number): string {
  const c = (n: number) => {
    const k = (n + hue / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return hex2(c(5)) + hex2(c(3)) + hex2(c(1));
}

export function aciToHex(index: number): string {
  const i = Number.isInteger(index) && index >= 1 && index <= 255 ? index : 7;
  if (i < 10) return `#${FIXED[i]}`;
  if (i >= 250) return `#${GREYS[i - 250]}`;
  const hue = Math.floor((i - 10) / 10) * 15;
  const shade = (i - 10) % 10;
  return `#${hsv(hue, shade % 2 ? 0.5 : 1, VALUES[shade >> 1])}`;
}

/** The colour to draw a layer in: true colour first, else its ACI; 7 is white on dark, black on light. */
export function layerColor(layer: { color: number; trueColor: number | null }, theme: 'dark' | 'light'): string {
  if (layer.trueColor != null) return `#${layer.trueColor.toString(16).padStart(6, '0')}`;
  if (layer.color === 7) return theme === 'light' ? '#000000' : '#ffffff';
  return aciToHex(layer.color);
}
