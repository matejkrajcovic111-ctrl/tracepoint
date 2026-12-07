import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { stationsOf, stepStation, thinStations, type ScanPhotos } from '../src/viewer/photocam.ts';

const CAM = { w: 1024, h: 1024, fx: 512, fy: 512, cx: 512, cy: 512 };
const ID: [number, number, number, number] = [1, 0, 0, 0];
const ph = (name: string, p: [number, number, number]) => ({ name, cam: '0', p, q: ID });

describe('stationsOf', () => {
  it('groups the photos taken at one moment (camera_k/<time>_<n>.jpg) into a spot at their mean position, in time order', () => {
    const scans: ScanPhotos[] = [{ scanId: 3, cameras: { '0': CAM }, photos: [
      ph('camera_1/20.5_0.jpg', [10, 0, 2]),
      ph('camera_0/10.5_0.jpg', [0, 0, 2]),
      ph('camera_0/10.5_1.jpg', [0, 0.2, 2]),
      ph('camera_1/10.5_2.jpg', [0, 0.1, 2.3]),
      ph('camera_0/20.5_1.jpg', [10, 0, 2]),
    ] }];
    const st = stationsOf(scans);
    assert.equal(st.length, 2);
    assert.equal(st[0].scanId, 3);
    assert.equal(st[0].key, '10.5');
    assert.equal(st[0].photos.length, 3);
    assert.ok(Math.abs(st[0].p[1] - 0.1) < 1e-9 && Math.abs(st[0].p[2] - 2.1) < 1e-9);
    assert.equal(st[1].key, '20.5');
  });

  it('time order is numeric: 9.5 before 10.5 (not as text)', () => {
    const scans: ScanPhotos[] = [{ scanId: 1, cameras: { '0': CAM }, photos: [ph('camera_0/10.5_0.jpg', [1, 0, 0]), ph('camera_0/9.5_0.jpg', [0, 0, 0])] }];
    assert.deepEqual(stationsOf(scans).map((x) => x.key), ['9.5', '10.5']);
  });
});

describe('thinStations', () => {
  it('keeps a spot every so many metres along each scan', () => {
    const st = [0, 1, 2, 3.5, 4, 8].map((x, i) => ({ scanId: 1, key: String(i), p: [x, 0, 0] as [number, number, number], photos: [] }));
    assert.deepEqual(thinStations(st, 3).map((s) => s.key), ['0', '3', '5']);
    const two = [...st.slice(0, 2), { ...st[1], scanId: 2, key: 'b' }];
    assert.deepEqual(thinStations(two, 3).map((s) => s.key), ['0', 'b']); // every scan starts its own row
  });
});

describe('stepStation', () => {
  const st = ['a', 'b', 'c'].map((key, i) => ({ scanId: 1, key, p: [i, 0, 0] as [number, number, number], photos: [] }));
  it('goes to the previous / next spot of the same scan', () => {
    assert.equal(stepStation(st, st[1], 1)?.key, 'c');
    assert.equal(stepStation(st, st[1], -1)?.key, 'a');
    assert.equal(stepStation(st, st[2], 1), null);
  });
});

describe('stationsOf with the fisheyes', () => {
  it('puts the two fisheye photos of a moment (camera_0/<time>.jpg, camera_1/<time>.jpg) in one spot', () => {
    const scans: ScanPhotos[] = [{ scanId: 1, cameras: { '0': CAM }, photos: [
      ph('camera_0/100.5.jpg', [0, 0, 0]), ph('camera_1/100.5.jpg', [0, 0.2, 0]), ph('camera_0/101.5.jpg', [3, 0, 0]),
    ] }];
    const s = stationsOf(scans);
    assert.deepEqual(s.map((x) => [x.key, x.photos.length]), [['100.5', 2], ['101.5', 1]]);
  });
});
