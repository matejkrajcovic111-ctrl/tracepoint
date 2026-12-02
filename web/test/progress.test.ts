import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { backgroundProgress, fmtDuration, parseProgress, Rate } from '../src/progress.ts';

describe('parseProgress', () => {
  it('reads total percent and stage from PotreeConverter lines', () => {
    assert.deepEqual(parseProgress('[ 78%, 63s], [INDEXING: 35%, duration: 20s, throughput: 4.1MPs][RAM: 3.1GB (highest 3.4GB), CPU: 89%]'),
      { percent: 78, stage: 'indexing' });
    assert.deepEqual(parseProgress('[3%, 2s], [COUNTING: 41%, duration: 2s, throughput: 21MPs]'), { percent: 3, stage: 'counting' });
  });
  it('reads cleaning progress and ignores chatter', () => {
    assert.deepEqual(parseProgress('[CLEANING 42%]'), { percent: 42, stage: 'cleaning' });
    assert.deepEqual(parseProgress('[NORMALS 30%]'), { percent: 30, stage: 'normals' });
    assert.deepEqual(parseProgress('[EXPORT 70%]'), { percent: 70, stage: 'export' });
    assert.equal(parseProgress('INFO(indexer.cpp:1699): finished indexing chunk r4206'), null);
    assert.equal(parseProgress('CPU: 89%'), null);
  });
});

describe('backgroundProgress', () => {
  it('turns a scan\'s background normals state into a progress like a log line', () => {
    assert.deepEqual(backgroundProgress({ phase: 'export', percent: 30 }), { percent: 30, stage: 'export' });
    assert.deepEqual(backgroundProgress({ phase: 'normals', percent: 40 }), { percent: 40, stage: 'normals' });
    assert.deepEqual(backgroundProgress({ phase: 'rebuild', percent: 60 }), { percent: 60, stage: null });
    assert.equal(backgroundProgress({ phase: 'waiting', percent: 0 }), null);
    assert.equal(backgroundProgress(null), null);
  });
});

describe('Rate', () => {
  it('gives speed and time left over the window', () => {
    const r = new Rate(5000);
    assert.equal(r.speed, null);
    r.add(0, 0); r.add(1000, 10e6); r.add(2000, 20e6);
    assert.equal(r.speed, 10e6);
    assert.equal(r.secondsLeft(100e6), 8);
  });
  it('formats durations', () => {
    assert.equal(fmtDuration(42), '42 s');
    assert.equal(fmtDuration(125), '2 min 5 s');
    assert.equal(fmtDuration(3725), '1 h 2 min');
  });
});
