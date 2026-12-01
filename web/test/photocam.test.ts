import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FAR_SURFACE, groundHeightFrom, groundSamplesNear, nearestCapture, nearestStation, photoRay, pickOnScreen, projectToPhoto, type ScanPhotos, type Station } from '../src/viewer/photocam.ts';

const PIN = { w: 1024, h: 1024, fx: 512, fy: 512, cx: 512, cy: 512 };
// An ideal fisheye (no distortion terms): θ maps straight to the radius, r = f·θ.
const FISH = { model: 'kb4' as const, w: 4000, h: 3000, fx: 1000, fy: 1000, cx: 2000, cy: 1500, k: [0, 0, 0, 0] };
const ID: [number, number, number, number] = [1, 0, 0, 0];
const S = Math.SQRT1_2;
const close = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

describe('projectToPhoto (what the photo sphere draws in each direction)', () => {
  it('puts the viewing direction at the principal point, as a share of the photo (0…1, y down)', () => {
    const p = projectToPhoto(PIN, ID, [0, 0, 1])!;
    assert.ok(close(p.u, 0.5) && close(p.v, 0.5));
    const f = projectToPhoto(FISH, ID, [0, 0, 1])!;
    assert.ok(close(f.u, 0.5) && close(f.v, 0.5));
  });

  it('pinhole: right and down follow the image, nothing behind the camera', () => {
    const p = projectToPhoto(PIN, ID, [0.5, -0.25, 1])!;
    assert.ok(close(p.u, (512 + 256) / 1024) && close(p.v, (512 - 128) / 1024));
    assert.equal(projectToPhoto(PIN, ID, [0, 0, -1]), null);
  });

  it('fisheye: the angle off the axis sets the distance from the centre, beyond 90° too', () => {
    const side = projectToPhoto(FISH, ID, [1, 0, 0])!; // 90° to the right
    assert.ok(close(side.u, (2000 + 1000 * Math.PI / 2) / 4000) && close(side.v, 0.5));
    const back = projectToPhoto(FISH, ID, [1, 0, -0.1])!; // a little behind (96°): still on the photo
    assert.ok(back.u > side.u && back.u < 1);
    assert.equal(projectToPhoto(FISH, ID, [0, 0, -1]), null); // straight behind: off the photo
  });

  it('turns the direction into the camera first (world → camera rotation)', () => {
    // R rows: (1,0,0), (0,0,-1), (0,1,0): the camera looks along world +y.
    const p = projectToPhoto(PIN, [S, S, 0, 0], [0, 1, 0])!;
    assert.ok(close(p.u, 0.5, 1e-9) && close(p.v, 0.5, 1e-9));
  });

  it('fades towards the edge of the photo (weight 1 inside, 0 at the edge)', () => {
    assert.equal(projectToPhoto(PIN, ID, [0, 0, 1])!.weight, 1);
    const edge = projectToPhoto(PIN, ID, [0.999, 0, 1])!;
    assert.ok(edge.weight < 0.1);
  });
});

const st = (scanId: number, key: string, p: [number, number, number]): Station => ({ scanId, key, p, photos: [] });

describe('nearestStation', () => {
  const list = [st(1, 'a', [0, 0, 0]), st(1, 'b', [10, 0, 0]), st(2, 'c', [20, 0, 5])];
  it('gives the spot closest to a point (to look at it from there)', () => {
    assert.equal(nearestStation([9, 1, 0], list, 30)?.key, 'b');
  });
  it('gives null when every spot is too far', () => {
    assert.equal(nearestStation([100, 0, 0], list, 30), null);
  });
});

describe('pickOnScreen (the ball under the mouse)', () => {
  it('takes the ball whose drawn circle (plus some slack) holds the mouse, the nearest one if several do', () => {
    const balls = [{ x: 100, y: 100, depth: 20, r: 4 }, { x: 104, y: 100, depth: 8, r: 6 }, { x: 300, y: 300, depth: 2, r: 30 }];
    assert.equal(pickOnScreen(balls, 102, 101, 8), 1);
    assert.equal(pickOnScreen(balls, 89, 100, 8), 0);
    assert.equal(pickOnScreen(balls, 200, 200, 8), null);
  });
  it('skips the ball you stand at (or one right beside you): it would fill the whole view', () => {
    assert.equal(pickOnScreen([{ x: 10, y: 10, depth: 1e-7, r: 5e6 }], 300, 300, 8), null);
    assert.equal(pickOnScreen([{ x: 10, y: 10, depth: 0.4, r: 400 }, { x: 300, y: 300, depth: 6, r: 6 }], 300, 300, 8), 1);
  });
  it('skips balls behind the camera', () => {
    assert.equal(pickOnScreen([{ x: 10, y: 10, depth: -1, r: 5 }], 10, 10, 8), null);
  });
});

describe('nearestCapture', () => {
  const scans: ScanPhotos[] = [{ scanId: 1, cameras: { '0': PIN }, photos: [
    { name: 'camera_0/a.jpg', cam: '0', p: [0, 0, 100], q: ID },
    { name: 'camera_0/b.jpg', cam: '0', p: [10, 0, 0], q: ID },
  ] }];
  it('gives the closest place the scanner went, on the map (height does not count)', () => {
    assert.deepEqual(nearestCapture([1, 0, 0], scans, 40), [0, 0, 100]);
  });
  it('gives null when the scanner never came within reach', () => {
    assert.equal(nearestCapture([100, 0, 0], scans, 40), null);
  });
});

describe('photoRay (each photo from its own camera, not from the spot between them)', () => {
  const close = (a: number[], b: number[], tol = 1e-9) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < tol, `${a} vs ${b}`));
  it('straight down: the ground point under the spot, seen from a camera 3.8 cm to the side', () => {
    const d = photoRay([0, 0, -1], [0.038, 0, 0], 1.7);
    const n = Math.hypot(0.038, 1.7);
    close(d, [-0.038 / n, 0, -1.7 / n]);
  });
  it('looking up or level: the ray ends FAR_SURFACE away, so the camera offset hardly matters', () => {
    const d = photoRay([0, 1, 0], [0.038, 0, 0], 1.7);
    close(d, [-0.038 / Math.hypot(0.038, FAR_SURFACE), FAR_SURFACE / Math.hypot(0.038, FAR_SURFACE), 0]);
  });
  it('with the camera at the spot it is the view direction itself (normalised)', () => {
    close(photoRay([3, 0, -4], [0, 0, 0], 1.7), [0.6, 0, -0.8]);
  });
});

describe('groundHeightFrom (how high a spot is above the ground, from the loaded points around it)', () => {
  const ring = (n: number, d: number, dz: number) => Array.from({ length: n }, () => ({ d, dz }));
  it('the median drop to the points within 1 m around, ignoring anything at or above about camera height', () => {
    const pts = [...ring(10, 0.5, -1.1), ...ring(11, 0.8, -1.2), ...ring(30, 0.5, 0.4), ...ring(30, 0.6, -0.1)];
    assert.equal(groundHeightFrom(pts), 1.2);
  });
  it('looks further out (2.5 m) when too few points are close, and gives up with none', () => {
    assert.equal(groundHeightFrom([...ring(3, 0.5, -1), ...ring(20, 2, -1.3)]), 1.3);
    assert.equal(groundHeightFrom([...ring(3, 0.5, -1), ...ring(20, 4, -1.3)]), null);
  });
});

describe('groundSamplesNear (the points around a photo spot, from the loaded cloud pieces)', () => {
  // Each piece stores its points relative to its own corner (offset); the spot is in scene coordinates.
  const piece = (offset: [number, number, number], pts: number[][]) => ({ offset, positions: Float32Array.from(pts.flat()) });
  const near = piece([100, 200, 10], [[0, 0, 0], [1, 0, -1], [0, 2, -2], [3, 0, 0], [0.5, 0.5, 5]]);
  const far = piece([500, 500, 0], [[0, 0, 0], [1, 1, 1]]);

  it('every point within r horizontally, with its distance and height relative to the spot', () => {
    const s = groundSamplesNear([near, far], [100, 200, 11], 2.5);
    const got = s.map((x) => [Math.round(x.d * 1000) / 1000, x.dz]).sort((a, b) => a[0] - b[0]);
    assert.deepEqual(got, [[0, -1], [Math.round(Math.SQRT1_2 * 1000) / 1000, 4], [1, -2], [2, -3]]);
  });

  it('the same samples as moving every point into the scene one by one', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const pieces = Array.from({ length: 20 }, (_, k) => piece([k * 1.5, -k, k * 0.1], Array.from({ length: 500 }, () => [rnd() * 8, rnd() * 8, rnd() * 3 - 2])));
    const spot: [number, number, number] = [9, -4, 1.2];
    const naive: { d: number; dz: number }[] = [];
    for (const p of pieces) for (let i = 0; i < p.positions.length; i += 3) {
      const x = p.positions[i] + p.offset[0], y = p.positions[i + 1] + p.offset[1], z = p.positions[i + 2] + p.offset[2];
      const d = Math.hypot(x - spot[0], y - spot[1]);
      if (d < 2.5) naive.push({ d, dz: z - spot[2] });
    }
    const fast = groundSamplesNear(pieces, spot, 2.5);
    assert.equal(fast.length, naive.length);
    assert.ok(naive.length > 100, String(naive.length));
    const key = (x: { d: number; dz: number }) => `${x.d.toFixed(6)} ${x.dz.toFixed(6)}`;
    assert.deepEqual(fast.map(key).sort(), naive.map(key).sort());
  });

  it('is fast enough to run on arrival at a dense spot (1.5 million points in well under 100 ms)', { skip: process.env.TP_SKIP_SPEED_TESTS === '1' && 'speed checks are off on this runner (TP_SKIP_SPEED_TESTS)' }, () => {
    const big = Array.from({ length: 150 }, (_, k) => piece([k % 10, Math.floor(k / 10), 0], [])).map((p, k) => {
      const a = new Float32Array(30_000);
      for (let i = 0; i < a.length; i++) a[i] = ((i * 7919 + k) % 1000) / 100;
      return { ...p, positions: a };
    });
    const t = performance.now();
    groundSamplesNear(big, [5, 5, 1], 2.5);
    const ms = performance.now() - t;
    assert.ok(ms < 100, `${ms.toFixed(1)} ms`);
  });
});
