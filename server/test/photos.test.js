// Scan photos: Lixel Studio's COLMAP folder (perspective/) parsed into an index in project coordinates.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { jpegWidth, parseFisheyeIndex, parsePhotoIndex, photoFileName, storedName } from '../lib/photos.js';

const CAMERAS = `# Camera list with one line of data per camera:
#   CAMERA_ID, MODEL, WIDTH, HEIGHT, PARAMS[]
# Number of cameras: 2
0 PINHOLE 1024 1024 512.00000000000011 512.00000000000011 512 512
2 PINHOLE 1024 768 500 501 512 384
`;
// The first photo is a real line from Púchov (its observations line shortened).
const IMAGES = `# Image list with two lines of data per image:
#   IMAGE_ID, QW, QX, QY, QZ, TX, TY, TZ, CAMERA_ID, NAME
#   POINTS2D[] as (X, Y, POINT3D_ID)
785 0.063943046199860562 0.18184255647129591 0.90803911110871038 -0.37189991152939178 -8.6378756126665976 1.0785566739397048 -1.4016957286858185 2 camera_0/1795955531.374584_2.jpg
448.78 112.78 65878 441.16 121.38 67816
786 1 0 0 0 -1 -2 -3 0 camera_1/1795955531.374584_0.jpg

`;
const MAP_CONFIG = JSON.stringify({ gnss_type: 'KROVAK', offset_xyz: [-474248.398271096, -1180957.6500674521, 265.39017887699998] });

describe('parsePhotoIndex', () => {
  const idx = parsePhotoIndex(CAMERAS, IMAGES, MAP_CONFIG);

  it('reads the pinhole cameras', () => {
    assert.deepEqual(idx.cameras['0'], { w: 1024, h: 1024, fx: 512.00000000000011, fy: 512.00000000000011, cx: 512, cy: 512 });
    assert.deepEqual(idx.cameras['2'], { w: 1024, h: 768, fx: 500, fy: 501, cx: 512, cy: 384 });
  });

  it('reads every photo once, skipping the observation lines, in project coordinates', () => {
    assert.equal(idx.photos.length, 2);
    const a = idx.photos[0];
    assert.equal(a.name, 'camera_0/1795955531.374584_2.jpg');
    assert.equal(a.cam, '2');
    assert.deepEqual(a.q, [0.063943046199860562, 0.18184255647129591, 0.90803911110871038, -0.37189991152939178]);
    // Camera centre = -Rᵀ t + offset: within a few centimetres of img_traj.csv's -474257.073, -1180955.93, 264.972.
    assert.ok(Math.abs(a.p[0] - -474257.052) < 0.01, String(a.p[0]));
    assert.ok(Math.abs(a.p[1] - -1180956.01) < 0.01, String(a.p[1]));
    assert.ok(Math.abs(a.p[2] - 264.976) < 0.01, String(a.p[2]));
    // Identity rotation: the centre is just -t (+ offset).
    assert.deepEqual(idx.photos[1].p.map((v) => +v.toFixed(6)), [-474248.398271 + 1, -1180957.650067 + 2, 265.390179 + 3].map((v) => +v.toFixed(6)));
  });

  it('refuses files that are not a COLMAP pinhole set', () => {
    assert.throws(() => parsePhotoIndex('0 OPENCV_FISHEYE 1024 1024 1 2 3 4 5 6 7 8\n', IMAGES, MAP_CONFIG), /pinhole/i);
    assert.throws(() => parsePhotoIndex(CAMERAS, '', MAP_CONFIG), /no photos/i);
    assert.throws(() => parsePhotoIndex(CAMERAS, IMAGES, '{}'), /offset/i);
    assert.throws(() => parsePhotoIndex(CAMERAS, IMAGES.replace(' 2 camera_0', ' 9 camera_0'), MAP_CONFIG), /camera 9/);
    assert.throws(() => parsePhotoIndex(CAMERAS, IMAGES.replace('camera_0/1795955531.374584_2.jpg', '../../etc/passwd'), MAP_CONFIG), /name/i);
  });
});

describe('file names', () => {
  it('maps upload names camera_k__file.jpg to the index names and back, nothing else', () => {
    assert.equal(photoFileName('camera_0/1795955531.374584_2.jpg'), 'camera_0__1795955531.374584_2.jpg');
    assert.equal(storedName('camera_0__1795955531.374584_2.jpg'), 'camera_0/1795955531.374584_2.jpg');
    assert.equal(storedName('../x.jpg'), null);
    assert.equal(storedName('camera_0__a/b.jpg'), null);
    assert.equal(storedName('camera_0__a.png'), null);
  });
});

// Two real lines of Motesice's img_traj.csv (the K1's two fisheyes at one moment; camera → world, absolute S-JTSK).
const TRAJ = `# Image list with transform from camera to world 
# timestamp imgname TX TY TZ QX QY QZ QW
1795429357.273171 camera_0/1795429357.273171.jpg -487254.296361013257 -1212271.633952074219 267.191089777585 -0.707130132681 0.077241109445 0.163122114875 0.683660706861
1795429357.273171 camera_1/1795429357.273171.jpg -487254.250000000000 -1212271.700000000000 267.190000000000 0.1 0.2 0.3 0.9273618495495703
`;

describe('parseFisheyeIndex', () => {
  const idx = parseFisheyeIndex(TRAJ);

  it('gives both fisheyes the K1 calibration (kb4), sized like the original 4000 × 3000 photos', () => {
    assert.equal(idx.cameras.camera_0.model, 'kb4');
    assert.equal(idx.cameras.camera_0.w, 4000);
    assert.equal(idx.cameras.camera_1.h, 3000);
    assert.equal(idx.cameras.camera_1.k.length, 4);
    assert.ok(Math.abs(idx.cameras.camera_0.fx - 962.04) < 0.01);
  });

  it('keeps the centre as it is and turns the camera → world rotation into world → camera', () => {
    assert.deepEqual(idx.photos[0], {
      name: 'camera_0/1795429357.273171.jpg', cam: 'camera_0',
      p: [-487254.296361013257, -1212271.633952074219, 267.191089777585],
      q: [0.683660706861, 0.707130132681, -0.077241109445, -0.163122114875],
    });
    assert.equal(idx.photos.length, 2);
  });

  it('refuses a file without photo lines, or with a name that is not camera_k/file.jpg', () => {
    assert.throws(() => parseFisheyeIndex('# nothing\n'), /no photos/);
    assert.throws(() => parseFisheyeIndex('1 ../x.jpg 1 2 3 0 0 0 1\n'), /camera_k/);
  });
});

describe('jpegWidth', () => {
  // SOI, an APP0 segment, then a baseline (C0) or progressive (C2) frame header: precision, height, width.
  const jpeg = (marker, w, h) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, marker, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
  it('reads the width from the frame header (baseline and progressive)', () => {
    assert.equal(jpegWidth(jpeg(0xc0, 4000, 3000)), 4000);
    assert.equal(jpegWidth(jpeg(0xc2, 3000, 2250)), 3000);
  });
  it('is null for anything it cannot read', () => {
    assert.equal(jpegWidth(Buffer.from([0xff, 0xd8, 0xff, 0xd9])), null);
    assert.equal(jpegWidth(Buffer.from('not a jpeg')), null);
  });
});
