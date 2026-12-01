// Classification by the AI service (a small network on a GPU computer, tools/classify/): the server sends the scan in
// tiles, gets a class per point, and writes the LAS classes. Here a fake service stands in for the network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { classifyAiToLas, serviceHealth } from '../lib/aiclassify.js';
import { CLASS } from '../lib/classes.js';
import { O, writePointsOctree } from './denoise.test.js';

/** A 60 m x 60 m flat street (points 0.5 m apart) with a 4 m tall wall standing on it at y = 30 m. */
function street() {
  const pts = [], kind = [];
  for (let x = 0; x <= 60; x += 0.5) for (let y = 0; y <= 60; y += 0.5) { pts.push([O[0] + x, O[1] + y, O[2]]); kind.push('ground'); }
  for (let x = 10; x <= 50; x += 0.25) for (let z = 0.25; z <= 4; z += 0.25) { pts.push([O[0] + x, O[1] + 30, O[2] + z]); kind.push('wall'); }
  return { pts, kind };
}

/** The classes of the service's model, in its order (tools/classify/ptv3seg.py). */
const MODEL = ['ground', 'building', 'natural', 'pole', 'car', 'fence', 'road marking', 'utility line', 'bollard', 'trash can', 'pedestrian'];

/**
 * A stand-in for tools/classify/service.py. label(x, y, z) in the tile's own coordinates, z from the tile's lowest
 * point; default: above 1 m is a building, the rest ground.
 */
function fakeService(label = (x, y, z) => (z > 1 ? 'building' : 'ground')) {
  const seen = { requests: 0, points: 0 };
  const srv = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ ok: true, version: 2, gpu: { name: 'Fake GPU', memoryMB: 8192 }, model: { name: 'fake', classes: MODEL } }));
    }
    const parts = [];
    req.on('data', (c) => parts.push(c));
    req.on('end', () => {
      const b = Buffer.concat(parts);
      const n = b.readUInt32LE(0);
      seen.requests++; seen.points += n;
      const at = (i, k) => b.readFloatLE(4 + 12 * i + 4 * k);
      let zmin = Infinity;
      for (let i = 0; i < n; i++) zmin = Math.min(zmin, at(i, 2));
      const out = Buffer.alloc(n);
      for (let i = 0; i < n; i++) out[i] = MODEL.indexOf(label(at(i, 0), at(i, 1), at(i, 2) - zmin));
      res.setHeader('Content-Type', 'application/octet-stream');
      res.end(out);
    });
  });
  return { srv, seen };
}

/** Classes of the points of a LAS 1.2 file written by LasWriter, with their z. */
function lasPoints(file) {
  const b = fs.readFileSync(file);
  const start = b.readUInt32LE(96), len = b.readUInt16LE(105), n = b.readUInt32LE(107);
  const sz = b.readDoubleLE(139), oz = b.readDoubleLE(171);
  return Array.from({ length: n }, (_, i) => ({ cls: b[start + i * len + 15] & 31, z: b.readInt32LE(start + i * len + 8) * sz + oz }));
}

describe('AI classification', () => {
  let dir, url, fake;
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-ai-'));
    writePointsOctree(dir, street().pts);
    fake = fakeService();
    await new Promise((r) => fake.srv.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${fake.srv.address().port}`;
  });
  after(() => { fake.srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  it('tells whether the service runs and what it has', async () => {
    const h = await serviceHealth(url);
    assert.equal(h.ok, true);
    assert.equal(h.gpu.name, 'Fake GPU');
    const off = await serviceHealth('http://127.0.0.1:1');
    assert.equal(off.ok, false);
    assert.match(off.error, /not running/i);
  });

  it('sends the scan in overlapping tiles, writes every point once with its class', async () => {
    const out = path.join(dir, 'ai.las');
    const seen = [];
    const r = await classifyAiToLas({ dir, out, url, tile: 20, margin: 4, onProgress: (f) => seen.push(f) });
    const { kind } = street();
    assert.equal(r.total, kind.length);
    assert.equal(r.kept, kind.length);
    const pts = lasPoints(out);
    assert.equal(pts.length, kind.length);
    // Several tiles. The street's points are 0.5 m apart, so the 5 cm thinning keeps them all; the margins go twice.
    assert.ok(fake.seen.requests >= 9, `${fake.seen.requests} requests`);
    assert.ok(fake.seen.points > kind.length);
    const high = pts.filter((p) => p.z - O[2] > 1.01), low = pts.filter((p) => p.z - O[2] < 0.01);
    assert.ok(high.every((p) => p.cls === CLASS.building), 'the wall above 1 m is building');
    assert.ok(low.every((p) => p.cls === CLASS.ground), 'the street is ground');
    assert.equal(r.counts.building, high.length);
    assert.ok(seen.length && seen.every((f) => f >= 0 && f <= 1) && seen.at(-1) === 1);
  });

  it('sends one point per 5 cm cell, and gives its class to every point of the cell', async () => {
    const dense = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-ai-dense-'));
    try {
      // A 1 m x 1 m patch 1 cm apart (10 201 points: about 400 cells), and a wall 2 m above it, also 1 cm apart.
      const pts = [];
      for (let x = 0; x <= 1.0001; x += 0.01) for (let y = 0; y <= 1.0001; y += 0.01) pts.push([O[0] + x, O[1] + y, O[2]], [O[0] + x, O[1] + y, O[2] + 2]);
      writePointsOctree(dense, pts);
      const before = fake.seen.points;
      const r = await classifyAiToLas({ dir: dense, out: path.join(dense, 'ai.las'), url });
      const sent = fake.seen.points - before;
      assert.ok(sent < pts.length / 10, `${sent} of ${pts.length} sent`);
      assert.equal(r.counts.building, pts.length / 2);
      assert.equal(r.counts.ground, pts.length / 2);
    } finally { fs.rmSync(dense, { recursive: true, force: true }); }
  });

  it('fails clearly when the service is not running, before writing anything', async () => {
    const out = path.join(dir, 'none.las');
    await assert.rejects(classifyAiToLas({ dir, out, url: 'http://127.0.0.1:1' }), /not running/i);
    assert.ok(!fs.existsSync(out));
  });

  it('passes on the error the service gives when a tile fails there', async () => {
    const bad = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/health') return res.end(JSON.stringify({ ok: true, model: { name: 'm', classes: ['ground'] } }));
      req.resume(); req.on('end', () => { res.statusCode = 500; res.end(JSON.stringify({ error: 'ValueError: data must be finite' })); });
    });
    await new Promise((r) => bad.listen(0, '127.0.0.1', r));
    try {
      await assert.rejects(classifyAiToLas({ dir, out: path.join(dir, 'bad.las'), url: `http://127.0.0.1:${bad.address().port}` }),
        /service failed: ValueError: data must be finite/);
    } finally { bad.close(); }
  });

  it('takes the ground from the ground finder: the AI keeps road markings on it and names what stands above', async () => {
    // A deliberately poor AI: the street is a car, except a road marking strip; the wall is ground up to 0.9 m.
    const poor = fakeService((x, y, z) => (z < 0.01 ? (Math.abs(y) < 1 ? 'road marking' : 'car') : z < 0.9 ? 'ground' : 'building'));
    await new Promise((r) => poor.srv.listen(0, '127.0.0.1', r));
    try {
      const out = path.join(dir, 'ground.las');
      const r = await classifyAiToLas({ dir, out, url: `http://127.0.0.1:${poor.srv.address().port}` });
      const pts = lasPoints(out);
      const street = pts.filter((p) => p.z - O[2] < 0.01), wallLow = pts.filter((p) => p.z - O[2] > 0.4 && p.z - O[2] < 0.85);
      assert.ok(street.length && street.every((p) => p.cls === CLASS.ground || p.cls === CLASS.roadMarking), 'the street is ground, not a car');
      assert.ok(street.some((p) => p.cls === CLASS.roadMarking), 'road markings stay');
      assert.ok(wallLow.length && wallLow.every((p) => p.cls === CLASS.unassigned), 'AI "ground" above the ground surface is not ground');
      assert.equal(r.counts.car ?? 0, 0);
      assert.ok(r.counts.ground > 0 && r.counts['road marking'] > 0 && r.counts.unassigned > 0, JSON.stringify(r.counts));
    } finally { poor.srv.close(); }
  });

  it('refuses a model whose classes it does not know', async () => {
    const odd = http.createServer((req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ ok: true, model: { name: 'm', classes: ['ground', 'dragon'] } })); });
    await new Promise((r) => odd.listen(0, '127.0.0.1', r));
    try {
      await assert.rejects(classifyAiToLas({ dir, out: path.join(dir, 'odd.las'), url: `http://127.0.0.1:${odd.address().port}` }), /dragon/);
    } finally { odd.close(); }
  });
});
