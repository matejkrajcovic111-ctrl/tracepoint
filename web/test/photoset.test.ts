import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { batches, findPhotoSets, matchSets, poseLinesOnly } from '../src/photoset.ts';

const f = (webkitRelativePath: string, size = 10) => ({ name: webkitRelativePath.split('/').pop()!, webkitRelativePath, size });

const A = 'motesice2311-2_2026-11-23-112219';
const B = 'motesice2311-3_2026-11-23-113658';
const result = (base: string, name: string) => [
  f(`${base}/${name}/map_config.json`),
  f(`${base}/${name}/${name}.las`, 7_000_000_000),
  f(`${base}/${name}/img_traj.csv`),
  f(`${base}/${name}/images/camera_0/1.5.jpg`, 400),
  f(`${base}/${name}/images/camera_1/1.5.jpg`, 500),
  f(`${base}/${name}/images/camera_1/thumbs.db`),
  f(`${base}/${name}/perspective/cameras.txt`),
  f(`${base}/${name}/perspective/images.txt`),
  f(`${base}/${name}/perspective/images/camera_0/1.5_0.jpg`, 100),
];

describe('findPhotoSets', () => {
  it('finds the fisheye photos (all round) of a scan\'s result folder, named after that folder', () => {
    const sets = findPhotoSets(result('P2/ResultData_0', A));
    assert.equal(sets.length, 1);
    const s = sets[0];
    assert.equal(s.name, A);
    assert.equal(s.kind, 'fisheye');
    assert.equal(s.index.traj?.webkitRelativePath, `P2/ResultData_0/${A}/img_traj.csv`);
    assert.deepEqual([...s.photos.keys()], ['camera_0__1.5.jpg', 'camera_1__1.5.jpg']);
    assert.equal(s.bytes, 900);
  });

  it('finds every scan in a folder of several (a whole job), in name order', () => {
    const sets = findPhotoSets([...result('Motesice 2/P3/R', B), ...result('Motesice 2/P2/R', A)]);
    assert.deepEqual(sets.map((s) => s.name), [A, B]);
  });

  it('falls back to the perspective views where there are no fisheyes', () => {
    const files = result('x', A).filter((x) => !x.webkitRelativePath.includes('img_traj') && !x.webkitRelativePath.includes(`${A}/images/`));
    const [s] = findPhotoSets(files);
    assert.equal(s.kind, 'perspective');
    assert.ok(s.index.cameras && s.index.images && s.index.mapConfig);
    assert.deepEqual([...s.photos.keys()], ['camera_0__1.5_0.jpg']);
  });

  it('finds nothing in a folder without photos', () => {
    assert.deepEqual(findPhotoSets([f('a/b.las'), f('a/img_traj.csv')]), []);
  });
});

describe('matchSets', () => {
  const sets = findPhotoSets([...result('j/P2', A), ...result('j/P3', B)]);
  it('pairs each scan named like a Lixel capture with the photos of that name', () => {
    const m = matchSets(sets, [{ id: 1, name: B }, { id: 2, name: 'Drone P1' }, { id: 3, name: `${A}.laz` }]);
    assert.deepEqual(m.map((x) => [x.set.name, x.scanId]), [[A, 3], [B, 1]]);
  });
  it('leaves photos without a scan of their name unpaired', () => {
    const m = matchSets(sets, [{ id: 1, name: B }]);
    assert.deepEqual(m.map((x) => [x.set.name, x.scanId]), [[A, null], [B, 1]]);
  });
  it('pairs the only photos found with the only scan asked about, whatever its name', () => {
    const one = findPhotoSets(result('j/P2', A));
    assert.deepEqual(matchSets(one, [{ id: 7, name: 'Hlavná ulica' }], { single: true }).map((x) => x.scanId), [7]);
  });
});

describe('poseLinesOnly', () => {
  it('keeps the header and the pose lines, drops the 2D observations', () => {
    const txt = '# a\n1 1 0 0 0 1 2 3 0 camera_0/a.jpg\n1.5 2.5 7 3.5 4.5 -1\r\n2 1 0 0 0 1 2 3 0 camera_0/b.jpg\n\n';
    assert.equal(poseLinesOnly(txt), '# a\n1 1 0 0 0 1 2 3 0 camera_0/a.jpg\n2 1 0 0 0 1 2 3 0 camera_0/b.jpg\n');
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
