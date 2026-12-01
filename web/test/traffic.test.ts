import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fmtRate, TrafficMeter } from '../src/traffic.ts';

describe('traffic meter', () => {
  it('averages over the last 2 seconds', () => {
    const m = new TrafficMeter();
    for (let i = 1; i <= 20; i++) m.addDown(50_000, 1000 + i * 100); // 1 MB from t=1.1 s to t=3.0 s
    m.addUp(4000, 2500);
    const r = m.rates(3000);
    assert.ok(Math.abs(r.down - 500_000) < 1, String(r.down));
    assert.equal(r.up, 2000);
  });

  it('drops samples older than 2 seconds but keeps the totals', () => {
    const m = new TrafficMeter();
    m.addDown(1000, 0);
    m.addUp(10, 0);
    assert.deepEqual(m.rates(2500), { down: 0, up: 0 });
    assert.deepEqual(m.totals(), { down: 1000, up: 10 });
  });

  it('ignores nonsense', () => {
    const m = new TrafficMeter();
    m.addDown(-5, 0); m.addDown(Number.NaN, 0);
    assert.deepEqual(m.totals(), { down: 0, up: 0 });
  });
});

describe('rate format', () => {
  it('reads like 0 B/s, 820 B/s, 12 kB/s, 1.2 MB/s', () => {
    assert.equal(fmtRate(0), '0 B/s');
    assert.equal(fmtRate(820), '820 B/s');
    assert.equal(fmtRate(12_400), '12 kB/s');
    assert.equal(fmtRate(1_250_000), '1.2 MB/s');
    assert.equal(fmtRate(25_000_000), '25 MB/s');
  });
});
