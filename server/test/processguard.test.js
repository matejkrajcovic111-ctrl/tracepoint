// A promise nobody waited on that fails (a background fetch, a stray task) is logged, not a crash: Node's default
// stopped the whole server for everyone over it (uploads cut off, conversions restarted).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';

const GUARD = new URL('../lib/processguard.js', import.meta.url).href;

function run(code) {
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 10_000 });
}

describe('guardProcess', () => {
  it('logs an unhandled rejection and keeps running', () => {
    const r = run(`import { guardProcess } from '${GUARD}'; guardProcess();
      Promise.reject(new Error('lost fetch'));
      setTimeout(() => console.log('still alive'), 50);`);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /still alive/);
    assert.match(r.stderr, /lost fetch/);
  });

  it('without it Node stops (what the guard is for)', () => {
    const r = run(`Promise.reject(new Error('lost fetch')); setTimeout(() => console.log('still alive'), 50);`);
    assert.notEqual(r.status, 0);
    assert.doesNotMatch(r.stdout, /still alive/);
  });
});
