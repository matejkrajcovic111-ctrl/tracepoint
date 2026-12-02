import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { batches, checkPhotos, lasExtent, photosInFolder, readTraj } from '../src/photoset.ts';

const f = (webkitRelativePath: string, size = 10) => ({ name: webkitRelativePath.split('/').pop()!, webkitRelativePath, size });

const A = 'motesice2311-2_2026-11-23-112219';
/** A scan's result folder as Lixel Studio writes it, under base. */
const result = (base: string, name: string) => [
  f(`${base}/${name}/map_config.json`),
  f(`${base}/${name}/${name}.las`, 7_000_000_000),
  f(`${base}/${name}/img_traj.csv`),
  f(`${base}/${name}/img_traj_rpy.csv`),
  f(`${base}/${name}/images/camera_0/1.5.jpg`, 400),
  f(`${base}/${name}/images/camera_1/1.5.jpg`, 500),
  f(`${base}/${name}/images/camera_1/thumbs.db`),
  f(`${base}/${name}/perspective/cameras.txt`),
  f(`${base}/${name}/perspective/images.txt`),
  f(`${base}/${name}/perspective/images/camera_0/1.5_0.jpg`, 100),
];

describe('photosInFolder', () => {
  it('takes the two fisheyes from the images folder (the browser lists only that folder)', () => {
    const r = photosInFolder([f('images/camera_0/1.5.jpg', 400), f('images/camera_1/1.5.jpg', 500), f('images/camera_1/thumbs.db')]);
    assert.ok(!('error' in r));
    assert.deepEqual([...r.photos.keys()], ['camera_0__1.5.jpg', 'camera_1__1.5.jpg']);
    assert.equal(r.bytes, 900);
    assert.equal(r.traj, null); // asked for in a second step
  });

  it('also takes a scan\'s whole result folder: img_traj.csv is found, the perspective views are left out', () => {
    const r = photosInFolder(result('R', A));
    assert.ok(!('error' in r));
    assert.deepEqual([...r.photos.keys()], ['camera_0__1.5.jpg', 'camera_1__1.5.jpg']);
    assert.equal(r.traj?.webkitRelativePath, `R/${A}/img_traj.csv`);
  });

  it('refuses a folder with several scans\' photos (which scan would they be?) and one without photos', () => {
    assert.deepEqual(photosInFolder([...result('j/P2', A), ...result('j/P3', 'other')]), { error: 'several' });
    assert.deepEqual(photosInFolder([f('a/b.las'), f('a/img_traj.csv')]), { error: 'none' });
    assert.deepEqual(photosInFolder([f(`${A}/perspective/images/camera_0/1.5_0.jpg`)]), { error: 'none' });
  });
});

const TRAJ = [
  '# Image list with transform from camera to world',
  '# timestamp imgname TX TY TZ QX QY QZ QW',
  '1.5 camera_0/1.5.jpg -474236.88 -1180955.22 264.8 -0.48 0.45 -0.47 0.57',
  '1.5 camera_1/1.5.jpg -474236.90 -1180955.30 264.8 -0.48 0.45 -0.47 0.57',
  '2.5 camera_0/2.5.jpg -474240.10 -1180950.00 264.9 -0.48 0.45 -0.47 0.57\r',
  'not a photo line',
  '',
].join('\n');

describe('readTraj', () => {
  it('reads each photo\'s name (as uploaded) and where it was taken', () => {
    assert.deepEqual(readTraj(TRAJ), [
      { name: 'camera_0__1.5.jpg', x: -474236.88, y: -1180955.22 },
      { name: 'camera_1__1.5.jpg', x: -474236.90, y: -1180955.30 },
      { name: 'camera_0__2.5.jpg', x: -474240.10, y: -1180950.00 },
    ]);
  });

  it('finds no photos in another file (img_traj_rpy.csv has other columns)', () => {
    assert.deepEqual(readTraj('# t name x y z roll pitch yaw\n1.5 camera_0/1.5.jpg 1 2 3 4 5 6\n'), []);
  });
});

describe('checkPhotos', () => {
  const traj = readTraj(TRAJ);
  const have = (...names: string[]) => new Map(names.map((n) => [n, f(n)]));
  const scan = { min: [-474300, -1181000, 200], max: [-474200, -1180900, 300] };

  it('passes the photos img_traj.csv lists, taken on the scan', () => {
    assert.equal(checkPhotos(traj, have('camera_0__1.5.jpg', 'camera_1__1.5.jpg', 'camera_0__2.5.jpg'), scan), null);
    assert.equal(checkPhotos(traj, have('camera_0__1.5.jpg', 'camera_1__1.5.jpg'), scan), null); // most of them
  });

  it('refuses photos that are not the ones img_traj.csv lists (another scan\'s images folder)', () => {
    assert.equal(checkPhotos(traj, have('camera_0__9.jpg', 'camera_1__9.jpg', 'camera_0__1.5.jpg'), scan), 'mismatch');
    assert.equal(checkPhotos([], have('camera_0__1.5.jpg'), scan), 'mismatch');
  });

  it('refuses photos taken away from the scan (the photos of another scan); 30 m around it still counts', () => {
    const all = have('camera_0__1.5.jpg', 'camera_1__1.5.jpg', 'camera_0__2.5.jpg');
    assert.equal(checkPhotos(traj, all, { min: [-474000, -1180800, 0], max: [-473900, -1180700, 9] }), 'elsewhere');
    assert.equal(checkPhotos(traj, all, { min: [-474215, -1180940, 0], max: [-474100, -1180800, 9] }), null);
  });

  it('skips the place check when the scan\'s extent is not known (an E57 being uploaded)', () => {
    assert.equal(checkPhotos(traj, have('camera_0__1.5.jpg', 'camera_1__1.5.jpg', 'camera_0__2.5.jpg'), null), null);
  });
});

describe('readTraj in positive S-JTSK', () => {
  it('turns the places negative, as the server keeps scans and photos', () => {
    const rows = readTraj(['1.5 camera_0/1.5.jpg 474100.5 1180900.25 264 0 0 0 1', '2.5 camera_1/2.5.jpg 474101 1180901 264 0 0 0 1'].join('\n'));
    assert.deepEqual(rows, [{ name: 'camera_0__1.5.jpg', x: -474100.5, y: -1180900.25 }, { name: 'camera_1__2.5.jpg', x: -474101, y: -1180901 }]);
  });
});

describe('lasExtent', () => {
  it('reads a LAS or LAZ file\'s extent from its header', () => {
    const b = new DataView(new ArrayBuffer(227));
    'LASF'.split('').forEach((c, i) => b.setUint8(i, c.charCodeAt(0)));
    [[179, 10.5], [187, 1.5], [195, 20.5], [203, 2.5], [211, 30.5], [219, 3.5]].forEach(([o, v]) => b.setFloat64(o, v, true));
    assert.deepEqual(lasExtent(b.buffer), { min: [1.5, 2.5, 3.5], max: [10.5, 20.5, 30.5] });
  });

  it('gives positive S-JTSK as the server will keep it: negative', () => {
    const b = new DataView(new ArrayBuffer(227));
    'LASF'.split('').forEach((c, i) => b.setUint8(i, c.charCodeAt(0)));
    [[179, 474323], [187, 474042], [195, 1181100], [203, 1180820], [211, 280], [219, 250]].forEach(([o, v]) => b.setFloat64(o, v, true));
    assert.deepEqual(lasExtent(b.buffer), { min: [-474323, -1181100, 250], max: [-474042, -1180820, 280] });
  });

  it('knows nothing of another file', () => {
    assert.equal(lasExtent(new ArrayBuffer(227)), null);
    assert.equal(lasExtent(new ArrayBuffer(10)), null);
  });
});

describe('batches', () => {
  it('cuts the photos into requests of at most N files and about M bytes', () => {
    const items = [5, 5, 5, 20, 1, 1].map((size, i) => ({ i, size }));
    assert.deepEqual(batches(items, 3, 12).map((b) => b.map((x) => x.i)), [[0, 1], [2], [3], [4, 5]]);
    assert.deepEqual(batches(items, 2, 1000).map((b) => b.map((x) => x.i)), [[0, 1], [2, 3], [4, 5]]);
    assert.deepEqual(batches([], 2, 10), []);
  });
});
