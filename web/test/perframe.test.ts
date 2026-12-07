// Many scans arrive one after another when a project opens; the Display panel and the parcels redrew for each one
// (the panel's rebuild forces a page layout). The notice now goes out once per frame however many scans changed.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { oncePerFrame } from '../src/perframe.ts';

describe('oncePerFrame', () => {
  it('any number of calls in one frame run the function once, in the next frame', () => {
    const frames: (() => void)[] = [];
    let runs = 0;
    const poke = oncePerFrame(() => runs++, (cb) => { frames.push(cb); });
    poke(); poke(); poke();
    assert.equal(runs, 0);
    assert.equal(frames.length, 1);
    frames.shift()!();
    assert.equal(runs, 1);
  });

  it('a call after that frame runs it again', () => {
    const frames: (() => void)[] = [];
    let runs = 0;
    const poke = oncePerFrame(() => runs++, (cb) => { frames.push(cb); });
    poke(); frames.shift()!();
    poke(); frames.shift()!();
    assert.equal(runs, 2);
  });
});
