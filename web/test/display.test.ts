import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  attributeRange, availableColorModes, DEFAULT_DISPLAY, detailToNodePixels, effectiveColorMode, HEIGHT_BANDS, normalizeDisplay, PARCEL_RANGES, SCAN_PALETTE,
  scanColor, type AttrInfo,
} from '../src/viewer/display.ts';

// Attributes like the P1_kanal SLAM scans: RGB and intensity vary, classification is 0 everywhere.
const slam: AttrInfo[] = [
  { name: 'intensity', min: [0], max: [255] },
  { name: 'classification', min: [0], max: [0] },
  { name: 'rgb', min: [0, 0, 0], max: [65535, 65535, 65535] },
];

describe('normalizeDisplay', () => {
  it('defaults to round points, adaptive size, 4 M budget, EDL on, RGB', () => {
    assert.deepEqual(normalizeDisplay(undefined), DEFAULT_DISPLAY);
    assert.equal(DEFAULT_DISPLAY.shape, 'round');
  });

  it('keeps valid values', () => {
    const s = { shape: 'paraboloid', size: 2.5, sizeMode: 'fixed', budget: 17, detail: 2.5, denseView: false, edl: false, edlStrength: 1, edlRadius: 2, color: 'intensity', brightness: 0.35, hiddenClasses: [3, 5], heightBand: 0.5, heightFrom: 'ground', sky: 'gradient', parcels: true, parcelRange: 250, smoothEdges: false, shading: false, shadeStrength: 0.5 };
    assert.deepEqual(normalizeDisplay(s), s);
  });

  it('parcel range: 30, 100, 250 or 500 m, 100 by default and for anything else', () => {
    assert.equal(DEFAULT_DISPLAY.parcelRange, 100);
    assert.equal(normalizeDisplay({ parcelRange: 500 }).parcelRange, 500);
    assert.equal(normalizeDisplay({ parcelRange: 77 }).parcelRange, 100);
    assert.equal(normalizeDisplay({ parcelRange: 'x' }).parcelRange, 100);
    assert.deepEqual([...PARCEL_RANGES], [30, 100, 250, 500]);
  });

  it('has no Smooth surfaces setting any more (an old saved "smooth" is dropped)', () => {
    assert.ok(!('smooth' in DEFAULT_DISPLAY));
    assert.ok(!('smooth' in normalizeDisplay({ smooth: true })));
  });

  it('smooth edges are on by default, also for settings saved before they existed', () => {
    assert.equal(DEFAULT_DISPLAY.smoothEdges, true);
    assert.equal(normalizeDisplay({ edl: false }).smoothEdges, true);
    assert.equal(normalizeDisplay({ smoothEdges: 'no' }).smoothEdges, true);
    assert.equal(normalizeDisplay({ smoothEdges: false }).smoothEdges, false);
  });

  it('shading like 3Dsurvey is on by default at strength 0.8, clamped to 0…1', () => {
    assert.equal(DEFAULT_DISPLAY.shading, true);
    assert.equal(DEFAULT_DISPLAY.shadeStrength, 0.8);
    assert.equal(normalizeDisplay({ edl: true }).shading, true);
    assert.equal(normalizeDisplay({ shadeStrength: 3 }).shadeStrength, 1);
    assert.equal(normalizeDisplay({ shadeStrength: -1 }).shadeStrength, 0);
  });

  it('replaces unknown choices and clamps numbers', () => {
    const s = normalizeDisplay({ shape: 'star', size: 99, budget: 99, detail: 0, smooth: 'yes', edl: 'yes', edlStrength: -1, edlRadius: NaN, color: 'x' });
    assert.equal(s.shape, 'round');
    assert.equal(s.size, 6);
    assert.equal(s.budget, 30);
    assert.equal(s.detail, 0.5);
    // On by default: it only takes effect on scans a master chose to densify.
    assert.equal(s.denseView, true);
    assert.equal(normalizeDisplay({ budget: 'many' }).budget, 4);
    assert.equal(s.edl, true);
    assert.equal(s.edlStrength, 0);
    assert.equal(s.edlRadius, DEFAULT_DISPLAY.edlRadius);
    assert.equal(s.color, 'rgb');
  });
});

describe('height bands and ground', () => {
  it('defaults to no bands, from sea level', () => {
    assert.equal(DEFAULT_DISPLAY.heightBand, 0);
    assert.equal(DEFAULT_DISPLAY.heightFrom, 'sea');
  });

  it('keeps only the offered band sizes and references', () => {
    for (const b of HEIGHT_BANDS) assert.equal(normalizeDisplay({ heightBand: b }).heightBand, b);
    assert.deepEqual([...HEIGHT_BANDS], [0, 0.1, 0.25, 0.5, 1, 2]);
    assert.equal(normalizeDisplay({ heightBand: 0.3 }).heightBand, 0);
    assert.equal(normalizeDisplay({ heightBand: 'big' }).heightBand, 0);
    assert.equal(normalizeDisplay({ heightFrom: 'moon' }).heightFrom, 'sea');
  });

  it('takes scan and time as colour modes', () => {
    assert.equal(normalizeDisplay({ color: 'scan' }).color, 'scan');
    assert.equal(normalizeDisplay({ color: 'time' }).color, 'time');
  });
});

describe('scan colours', () => {
  it('gives the first scans clearly different colours and repeats after the palette', () => {
    const c = [0, 1, 2, 3].map(scanColor);
    assert.equal(new Set(c.map((x) => x.join())).size, 4);
    for (const x of c) for (const v of x) assert.ok(v >= 0 && v <= 1);
    assert.deepEqual(scanColor(SCAN_PALETTE.length), scanColor(0));
  });
});

describe('detail', () => {
  it('×1 is the library default (a node is refined from 50 px on); more detail refines smaller, further nodes', () => {
    assert.equal(DEFAULT_DISPLAY.detail, 1);
    assert.equal(detailToNodePixels(1), 50);
    assert.equal(detailToNodePixels(2), 25);
    assert.equal(detailToNodePixels(0.5), 100);
  });
});

describe('availableColorModes', () => {
  it('offers RGB, height and intensity for the SLAM scans, not constant classification', () => {
    assert.deepEqual(availableColorModes([slam]), ['rgb', 'height', 'intensity', 'scan']);
  });

  it('offers classification when one scan has varying classes', () => {
    const drone: AttrInfo[] = [{ name: 'classification', min: [1], max: [6] }];
    assert.deepEqual(availableColorModes([slam, drone]), ['rgb', 'height', 'intensity', 'classification', 'scan']);
  });

  it('offers time when a scan has varying GPS time', () => {
    const lixel: AttrInfo[] = [...slam, { name: 'gps-time', min: [1795434078.06], max: [1795434697.78] }];
    assert.deepEqual(availableColorModes([lixel]), ['rgb', 'height', 'intensity', 'scan', 'time']);
    const still: AttrInfo[] = [{ name: 'gps-time', min: [5], max: [5] }];
    assert.ok(!availableColorModes([still]).includes('time'));
  });

  it('always offers height, even with no attributes; scan only with a scan', () => {
    assert.deepEqual(availableColorModes([[]]), ['height', 'scan']);
    assert.deepEqual(availableColorModes([]), ['height']);
  });
});

describe('effectiveColorMode', () => {
  it('falls back to RGB, then height, when the choice is not available', () => {
    assert.equal(effectiveColorMode('classification', ['rgb', 'height']), 'rgb');
    assert.equal(effectiveColorMode('intensity', ['height']), 'height');
    assert.equal(effectiveColorMode('intensity', ['rgb', 'height', 'intensity']), 'intensity');
  });
});

describe('attributeRange', () => {
  it('spans all scans that have the attribute', () => {
    assert.deepEqual(attributeRange([[{ name: 'intensity', min: [0], max: [150] }], slam], 'intensity'), [0, 255]);
    assert.equal(attributeRange([slam], 'gps-time'), null);
  });
});

describe('brightness', () => {
  it('maps the slider to a gamma lift; 0 changes nothing; saved values are clamped', async () => {
    const { brightnessToShader, normalizeDisplay } = await import('../src/viewer/display.ts');
    assert.deepEqual(brightnessToShader(0), { gamma: 1, offset: 0 });
    const up = brightnessToShader(1), down = brightnessToShader(-1);
    assert.ok(up.gamma < 0.4 && up.offset > 0);
    assert.ok(down.gamma > 2.5 && down.offset < 0);
    // A dark asphalt grey (0.1) gains far more than a light one (0.8).
    const lift = (c: number) => Math.pow(c, up.gamma) + up.offset - c;
    assert.ok(lift(0.1) > 2 * lift(0.8));
    assert.equal(normalizeDisplay({ brightness: 7 }).brightness, 1);
    assert.equal(normalizeDisplay({}).brightness, 0);
  });
});
