// Project thumbnails: a top view of the project's clouds, drawn on the server and kept until the scans change.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import zlib from 'node:zlib';
import { coarseFirst, encodePng, projectThumbnail, TopView, thumbKey } from '../lib/thumbnail.js';
import { client, startInstance, teamProject, writeTinyOctree } from './helpers.js';

/** PNG → { width, height, rgba } (8-bit RGBA, filter 0 rows, as encodePng writes them). */
function decodePng(buf) {
  assert.deepEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  let o = 8, width = 0, height = 0; const idat = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o), type = buf.toString('latin1', o + 4, o + 8), data = buf.subarray(o + 8, o + 8 + len);
    assert.equal(buf.readUInt32BE(o + 8 + len), zlib.crc32(buf.subarray(o + 4, o + 8 + len)), `crc of ${type}`);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); assert.equal(data[8], 8); assert.equal(data[9], 6); }
    if (type === 'IDAT') idat.push(data);
    o += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    assert.equal(raw[y * (width * 4 + 1)], 0);
    raw.copy(rgba, y * width * 4, y * (width * 4 + 1) + 1, (y + 1) * (width * 4 + 1));
  }
  return { width, height, rgba };
}
const px = (img, x, y) => [...img.rgba.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];

describe('thumbnail drawing', () => {
  it('encodes RGBA as a valid PNG', () => {
    const rgba = Buffer.from([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const img = decodePng(encodePng(3, 2, rgba));
    assert.equal(img.width, 3); assert.equal(img.height, 2);
    assert.deepEqual([...img.rgba], [...rgba]);
  });

  it('draws from above: north up, the highest point wins, empty stays transparent', () => {
    // 10 x 5 m, 2 px per metre at most → 20 x 10.
    const v = new TopView({ min: [0, 0], max: [10, 5] }, 20, 20);
    assert.equal(v.width, 20); assert.equal(v.height, 10);
    v.add(0.1, 4.9, 1, 255, 0, 0); // north-west corner → top left
    v.add(9.9, 0.1, 1, 0, 0, 255); // south-east → bottom right
    v.add(9.9, 0.1, 0.5, 0, 255, 0); // lower, hidden under the blue one
    const img = v.finish();
    assert.deepEqual(px(img, 0, 0), [255, 0, 0, 255]);
    assert.deepEqual(px(img, 19, 9), [0, 0, 255, 255]);
    assert.equal(px(img, 10, 5)[3], 0);
  });

  it('closes one-pixel gaps between points', () => {
    const v = new TopView({ min: [0, 0], max: [3, 1] }, 3, 3);
    v.add(0.5, 0.5, 0, 100, 100, 100); v.add(2.5, 0.5, 0, 200, 200, 200);
    const img = v.finish();
    assert.deepEqual(px(img, 1, 0), [150, 150, 150, 255]);
  });

  it('reads the coarse levels first, up to the point limit', () => {
    const big = { numPoints: 5, box: { min: [0, 0, 0], max: [8, 8, 8] } };
    const mid = { numPoints: 5, box: { min: [0, 0, 0], max: [4, 4, 4] } };
    const small = { numPoints: 5, box: { min: [0, 0, 0], max: [2, 2, 2] } };
    assert.deepEqual(coarseFirst([small, big, mid], 10), [big, mid]);
    assert.deepEqual(coarseFirst([small, big, mid], 1), [big]);
  });

  it('draws a project thumbnail from octrees (both encodings), coloured by RGB', async () => {
    for (const encoding of ['DEFAULT', 'BROTLI']) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-thumb-'));
      try {
        writeTinyOctree(dir, { encoding });
        const img = decodePng(await projectThumbnail([dir], { maxW: 60, maxH: 40 }));
        assert.ok(img.width <= 60 && img.height <= 40 && img.width > 0);
        const opaque = [];
        for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (px(img, x, y)[3]) opaque.push(px(img, x, y));
        assert.ok(opaque.length >= 10, `${encoding}: drawn pixels ${opaque.length}`);
        // rgb (i, 2i, 3i) with i < 30: 16-bit values this small are taken as 8-bit, blue the strongest.
        assert.ok(opaque.every(([r, g, b]) => b >= g && g >= r), encoding);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
  });

  it('has no thumbnail without clouds', async () => {
    assert.equal(await projectThumbnail([]), null);
  });

  it('keys a thumbnail by the ready scans and their conversion time', () => {
    const a = thumbKey([{ id: 1, converted_at: '2026-11-01T10:00:00Z' }]);
    assert.equal(a, thumbKey([{ id: 1, converted_at: '2026-11-01T10:00:00Z' }]));
    assert.notEqual(a, thumbKey([{ id: 1, converted_at: '2026-11-02T10:00:00Z' }]));
    assert.notEqual(a, thumbKey([{ id: 1, converted_at: '2026-11-01T10:00:00Z' }, { id: 2, converted_at: 'x' }]));
    assert.equal(thumbKey([]), null);
  });
});

describe('thumbnail address', () => {
  let inst, team, s1;
  before(async () => {
    inst = await startInstance();
    team = await teamProject(inst);
    const pid = team.project.id;
    s1 = inst.db.prepare(`INSERT INTO scans (project_id, name, kind, status, source_files, converted_at) VALUES (?, 'a', 'slam', 'ready', '[]', '2026-11-01T10:00:00Z')`).run(pid).lastInsertRowid;
    const dir = path.join(inst.cfg.projectsDir, String(pid), 'scans', String(s1));
    fs.mkdirSync(dir, { recursive: true });
    writeTinyOctree(dir, { encoding: 'BROTLI' });
  });
  after(() => inst.close());

  it('gives projects with clouds a versioned thumbnail address, shown to members', async () => {
    const list = (await team.master.get('/api/projects')).data;
    const p = list.find((x) => x.id === team.project.id);
    assert.match(p.thumbnail, new RegExp(`^/api/projects/${p.id}/thumbnail\\?v=[0-9a-f]+$`));
    const r = await fetch(inst.base + p.thumbnail, { headers: { cookie: team.jano.cookie } });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/png');
    decodePng(Buffer.from(await r.arrayBuffer()));
    // Kept on disk, drawn once.
    assert.ok(fs.existsSync(path.join(inst.cfg.projectsDir, String(p.id), 'thumbnail.png')));
  });

  it('changes the address when a scan changes and refuses outsiders', async () => {
    const before = (await team.master.get(`/api/projects/${team.project.id}`)).data.thumbnail;
    inst.db.prepare(`UPDATE scans SET converted_at = '2026-11-05T10:00:00Z' WHERE id = ?`).run(s1);
    const now = (await team.master.get(`/api/projects/${team.project.id}`)).data.thumbnail;
    assert.notEqual(now, before);
    const stranger = client(inst.base);
    assert.equal((await fetch(inst.base + now)).status, 401);
    assert.equal((await stranger.get(`/api/projects/${team.project.id}/thumbnail`)).status, 401);
  });

  it('has no thumbnail address without ready clouds', async () => {
    const p = (await team.master.post('/api/projects', { name: 'Prázdny' })).data;
    assert.equal(p.thumbnail, null);
    assert.equal((await team.master.get(`/api/projects/${p.id}/thumbnail`)).status, 404);
  });
});
