import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gridBearingToTrue, krovakToBessel, mapsEmbedUrl, mapsUrl, sjtskToWgs84, streetViewEmbedUrl, streetViewUrl } from '../src/geo.ts';

describe('S-JTSK (EPSG:5514) to latitude / longitude', () => {
  it('matches the EPSG worked example for the Krovak projection (Guidance Note 7-2, on the Bessel ellipsoid)', () => {
    // Example: 50°12'32.442"N, 16°50'59.179"E ↔ southing 1050538.643, westing 568990.997 (EPSG:5514: both negated).
    const [lat, lon] = krovakToBessel(-568990.997, -1050538.643);
    // The example gives the angles to 0.001" (3e-7°, about 3 cm).
    assert.ok(Math.abs(lat - (50 + 12 / 60 + 32.442 / 3600)) < 3e-7, String(lat));
    assert.ok(Math.abs(lon - (16 + 50 / 60 + 59.179 / 3600)) < 3e-7, String(lon));
  });

  it('puts the Púchov scan in Púchov (Slovakia, WGS84)', () => {
    const [lat, lon] = sjtskToWgs84(-474248.4, -1180957.7);
    assert.ok(lat > 49.10 && lat < 49.14, String(lat));
    assert.ok(lon > 18.30 && lon < 18.35, String(lon));
  });

  it('shifts the datum by tens of metres, as S-JTSK to WGS84 does (not a no-op)', () => {
    const [b1, l1] = krovakToBessel(-474248.4, -1180957.7);
    const [w1, wl1] = sjtskToWgs84(-474248.4, -1180957.7);
    const metres = Math.hypot((w1 - b1) * 111_000, (wl1 - l1) * 111_000 * Math.cos(w1 * Math.PI / 180));
    assert.ok(metres > 50 && metres < 200, `${metres} m`);
  });
});

describe('true bearing', () => {
  it('turns grid north into true north: S-JTSK is rotated several degrees in Slovakia', () => {
    const b = gridBearingToTrue(-474248.4, -1180957.7, 0);
    assert.ok(b > 350 || b < 10, String(b));
    assert.ok(Math.abs(((b + 180) % 360) - 180) > 3, `convergence ${b}`);
    const east = gridBearingToTrue(-474248.4, -1180957.7, 90);
    assert.ok(Math.abs(((east - b + 360) % 360) - 90) < 0.5, String(east - b));
  });
});

describe('Google Maps addresses', () => {
  it('opens the map at the spot, satellite, close in', () => {
    const u = new URL(mapsUrl(49.123456789, 18.3312345));
    assert.equal(u.origin + u.pathname, 'https://www.google.com/maps/@');
    assert.equal(u.searchParams.get('api'), '1');
    assert.equal(u.searchParams.get('map_action'), 'map');
    assert.equal(u.searchParams.get('center'), '49.1234568,18.3312345');
    assert.equal(u.searchParams.get('basemap'), 'satellite');
    assert.equal(u.searchParams.get('zoom'), '20');
  });

  it('opens Street View at the spot looking the same way', () => {
    const u = new URL(streetViewUrl(49.1, 18.3, 271.26));
    assert.equal(u.searchParams.get('map_action'), 'pano');
    assert.equal(u.searchParams.get('viewpoint'), '49.1000000,18.3000000');
    assert.equal(u.searchParams.get('heading'), '271');
  });
});

describe('Google Maps inside the tracepoint map window (embed addresses, no key)', () => {
  it('satellite map at the spot', () => {
    const u = new URL(mapsEmbedUrl(49.123456789, 18.3312345));
    assert.equal(u.origin + u.pathname, 'https://www.google.com/maps');
    assert.equal(u.searchParams.get('ll'), '49.1234568,18.3312345');
    assert.equal(u.searchParams.get('t'), 'k');
    assert.equal(u.searchParams.get('z'), '19');
    assert.equal(u.searchParams.get('output'), 'embed');
  });
  it('Street View at the spot, looking along the heading', () => {
    const u = new URL(streetViewEmbedUrl(49.1, 18.3, 271.6));
    assert.equal(u.searchParams.get('layer'), 'c');
    assert.equal(u.searchParams.get('cbll'), '49.1000000,18.3000000');
    assert.equal(u.searchParams.get('cbp'), '11,272,0,0,0');
    assert.equal(u.searchParams.get('output'), 'svembed');
  });
});
