// Scan photos over HTTP: the master uploads the index and the photos; masters see them all, workers those taken
// inside their own work areas.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { photosDir } from '../lib/photos.js';
import { client, lasBytes, startInstance, teamProject, waitFor } from './helpers.js';

const CAMERAS = '0 PINHOLE 1024 1024 512 512 512 512\n';
const IMAGES = `# header
10 1 0 0 0 -1 -2 -3 0 camera_0/a.jpg
1.0 2.0 3
11 1 0 0 0 -4 -5 -6 0 camera_1/b.jpg

`;
const MAP_CONFIG = JSON.stringify({ offset_xyz: [-474000, -1180000, 260] });
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);

function indexForm({ cameras = CAMERAS, images = IMAGES, map = MAP_CONFIG } = {}) {
  const f = new FormData();
  f.append('cameras', new Blob([cameras]), 'cameras.txt');
  f.append('images', new Blob([images]), 'images.txt');
  f.append('map_config', new Blob([map]), 'map_config.json');
  return f;
}
function photoForm(names) {
  const f = new FormData();
  for (const n of names) f.append('files', new Blob([JPEG]), n);
  return f;
}

describe('scan photos API', () => {
  let inst, team, scan;
  before(async () => {
    inst = await startInstance();
    team = await teamProject(inst, 'Fotky');
    const form = new FormData();
    form.append('files', new Blob([lasBytes()]), 'tile.laz');
    const up = await team.master.post(`/api/projects/${team.project.id}/scans`, form);
    scan = await waitFor(async () => {
      const s = (await team.master.get(`/api/scans/${up.data.id}`)).data;
      return s.status === 'ready' && s;
    });
  });
  after(() => inst.close());

  it('takes the index from the master only, and refuses one that is not a pinhole set', async () => {
    assert.equal((await team.jano.post(`/api/scans/${scan.id}/photos/index`, indexForm())).status, 403);
    const bad = await team.master.post(`/api/scans/${scan.id}/photos/index`, indexForm({ cameras: '0 OPENCV_FISHEYE 1 1 1 1 1 1 1 1 1 1\n' }));
    assert.equal(bad.status, 400);
    assert.match(bad.data.error, /pinhole/i);
    const ok = await team.master.post(`/api/scans/${scan.id}/photos/index`, indexForm());
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.deepEqual(ok.data, { count: 2, missing: ['camera_0__a.jpg', 'camera_1__b.jpg'] });
  });

  it('takes the fisheye index (img_traj.csv) instead, the photos then being the two fisheyes of each moment', async () => {
    const f = new FormData();
    const traj = ['# h', '1 camera_0/7.5.jpg -474000 -1180000 260 0 0 0 1', '1 camera_1/7.5.jpg -474000 -1180000 260 0 0 1 0', ''].join('\n');
    f.append('traj', new Blob([traj]), 'img_traj.csv');
    const r = await team.master.post(`/api/scans/${scan.id}/photos/index`, f);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data, { count: 2, missing: ['camera_0__7.5.jpg', 'camera_1__7.5.jpg'] });
    // Back to the pinhole set for the tests below.
    assert.equal((await team.master.post(`/api/scans/${scan.id}/photos/index`, indexForm())).status, 200);
  });

  it('stores only photos named in the index, and says which are still missing', async () => {
    const r = await team.master.post(`/api/scans/${scan.id}/photos`, photoForm(['camera_0__a.jpg', 'camera_0__zzz.jpg', '..__x.jpg']));
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data, { stored: 1, missing: ['camera_1__b.jpg'] });
    const dir = photosDir(inst.cfg, team.project.id, scan.id);
    assert.deepEqual(fs.readdirSync(`${dir}/camera_0`), ['a.jpg']);
    assert.equal((await team.jano.post(`/api/scans/${scan.id}/photos`, photoForm(['camera_1__b.jpg']))).status, 403);
    // Uploading the index again (resuming) keeps the photos already there.
    const again = await team.master.post(`/api/scans/${scan.id}/photos/index`, indexForm());
    assert.deepEqual(again.data.missing, ['camera_1__b.jpg']);
  });

  it('lists every photo to a master (in project coordinates)', async () => {
    const r = await team.master.get(`/api/projects/${team.project.id}/photos`);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.scans.length, 1);
    const s = r.data.scans[0];
    assert.equal(s.scanId, scan.id);
    assert.deepEqual(s.cameras['0'], { w: 1024, h: 1024, fx: 512, fy: 512, cx: 512, cy: 512 });
    assert.deepEqual(s.photos, [{ name: 'camera_0/a.jpg', cam: '0', p: [-474000 + 1, -1180000 + 2, 260 + 3], q: [1, 0, 0, 0] }]);
    assert.equal((await client(inst.base).get(`/api/projects/${team.project.id}/photos`)).status, 401);
  });

  it('a worker sees only the photos taken inside their own work areas', async () => {
    assert.deepEqual((await team.jano.get(`/api/projects/${team.project.id}/photos`)).data, { scans: [] }); // no area yet
    const id = (u) => team.users.find((x) => x.username === u).id;
    const square = (x, y, d) => [[x - d, y - d], [x + d, y - d], [x + d, y + d], [x - d, y + d]];
    for (const [u, poly] of [['jano', square(-473999, -1179998, 10)], ['eva', square(-475000, -1181000, 10)]]) {
      const a = await team.master.post(`/api/projects/${team.project.id}/areas`, { name: u, color: '#3b82f6', polygon: poly, workerId: id(u) });
      assert.equal(a.status, 201, JSON.stringify(a.data));
    }
    const jano = (await team.jano.get(`/api/projects/${team.project.id}/photos`)).data;
    assert.deepEqual(jano.scans.map((x) => x.photos.map((ph) => ph.name)), [['camera_0/a.jpg']]);
    assert.deepEqual((await team.eva.get(`/api/projects/${team.project.id}/photos`)).data, { scans: [] });
  });

  it('counts the photos of each scan for the scan list (masters only: no poses, quick)', async () => {
    const r = await team.master.get(`/api/projects/${team.project.id}/photos/summary`);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data, { scans: [{ scanId: scan.id, count: 1, expected: 2 }] });
    assert.equal((await team.jano.get(`/api/projects/${team.project.id}/photos/summary`)).status, 403);
  });

  it('serves a photo file only to whom it is listed, nothing outside the photo folders', async () => {
    const url = `/data/photos/${scan.id}/camera_0/a.jpg`;
    for (const who of [team.master, team.jano]) {
      const r = await who.get(url, { raw: true });
      assert.equal(r.status, 200);
      assert.match(r.headers.get('content-type'), /jpeg/);
    }
    assert.equal((await team.eva.get(url, { raw: true })).status, 404); // her area is elsewhere
    assert.equal((await client(inst.base).get(url, { raw: true })).status, 401);
    assert.equal((await team.jano.get(`/data/photos/${scan.id}/camera_1/b.jpg`, { raw: true })).status, 404);
    assert.equal((await team.jano.get(`/data/photos/${scan.id}/camera_0/..%2F..%2F..%2Ftracepoint.db`, { raw: true })).status, 404);
    assert.equal((await team.jano.get(`/data/photos/${scan.id}/index.json/x.jpg`, { raw: true })).status, 404);
  });

  it('removes the photos of an index that a new one replaces (the six views when the fisheyes come)', async () => {
    const dir = photosDir(inst.cfg, team.project.id, scan.id);
    assert.ok(fs.existsSync(`${dir}/camera_0/a.jpg`));
    const f = new FormData();
    const traj = ['1 camera_0/a.jpg -474000 -1180000 260 0 0 0 1', '1 camera_1/9.jpg -474000 -1180000 260 0 0 1 0', ''].join('\n');
    f.append('traj', new Blob([traj]), 'img_traj.csv');
    const r = await team.master.post(`/api/scans/${scan.id}/photos/index`, f);
    assert.deepEqual(r.data.missing, ['camera_1__9.jpg']);
    // a.jpg is in the new index too: kept. Back to the six-view index: 9.jpg is not in it, a.jpg still is.
    fs.mkdirSync(`${dir}/camera_1`, { recursive: true });
    fs.writeFileSync(`${dir}/camera_1/9.jpg`, "x");
    await team.master.post(`/api/scans/${scan.id}/photos/index`, indexForm());
    assert.ok(fs.existsSync(`${dir}/camera_0/a.jpg`));
    assert.ok(!fs.existsSync(`${dir}/camera_1/9.jpg`));
  });

  it('counts a photo smaller than its camera (sent shrunk) as still missing, so the full-size one replaces it', async () => {
    const jpeg = (w, h) => Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
    const f = new FormData();
    const traj = ['1 camera_0/s.jpg -474000 -1180000 260 0 0 0 1', '1 camera_1/s.jpg -474000 -1180000 260 0 0 1 0', ''].join('\n');
    f.append('traj', new Blob([traj]), 'img_traj.csv');
    assert.equal((await team.master.post(`/api/scans/${scan.id}/photos/index`, f)).status, 200);
    const dir = photosDir(inst.cfg, team.project.id, scan.id);
    fs.mkdirSync(`${dir}/camera_0`, { recursive: true });
    fs.mkdirSync(`${dir}/camera_1`, { recursive: true });
    fs.writeFileSync(`${dir}/camera_0/s.jpg`, jpeg(3000, 2250));
    fs.writeFileSync(`${dir}/camera_1/s.jpg`, jpeg(4000, 3000));
    const again = new FormData();
    again.append('traj', new Blob([traj]), 'img_traj.csv');
    assert.deepEqual((await team.master.post(`/api/scans/${scan.id}/photos/index`, again)).data.missing, ['camera_0__s.jpg']);
    const sum = (await team.master.get(`/api/projects/${team.project.id}/photos/summary`)).data.scans[0];
    assert.deepEqual(sum, { scanId: scan.id, count: 1, expected: 2 });
    // The shrunk one still shows meanwhile.
    assert.equal((await team.master.get(`/api/projects/${team.project.id}/photos`)).data.scans[0].photos.length, 2);
    const up = new FormData();
    up.append('files', new Blob([jpeg(4000, 3000)]), 'camera_0__s.jpg');
    assert.deepEqual((await team.master.post(`/api/scans/${scan.id}/photos`, up)).data, { stored: 1, missing: [] });
    await team.master.post(`/api/scans/${scan.id}/photos/index`, indexForm());
  });

  it('keeps the photos while the scan is in the bin and removes them when the bin item is emptied', async () => {
    const dir = photosDir(inst.cfg, team.project.id, scan.id);
    assert.equal((await team.master.del(`/api/scans/${scan.id}`)).status, 200);
    assert.ok(fs.existsSync(dir));
    assert.deepEqual((await team.master.get(`/api/projects/${team.project.id}/photos`)).data.scans, []);
    assert.equal((await team.master.get(`/data/photos/${scan.id}/camera_0/a.jpg`, { raw: true })).status, 404);
    const item = (await team.master.get('/api/trash')).data.items.find((i) => i.kind === 'scan' && i.scanId === scan.id);
    assert.equal((await team.master.del(`/api/trash/${item.id}`)).status, 200);
    assert.ok(!fs.existsSync(dir));
  });
});
