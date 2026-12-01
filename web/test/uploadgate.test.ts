import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { diskBusy } from '../src/uploadgate.ts';

describe('diskBusy (photos wait while scans are uploaded or converted)', () => {
  it('is busy while a scan is being sent or saved on the server', () => {
    assert.equal(diskBusy([{ state: 'uploading' }], []), true);
    assert.equal(diskBusy([{ state: 'saving' }], []), true);
  });
  it('is busy while a scan of the project is queued for conversion or converting', () => {
    assert.equal(diskBusy([], [{ status: 'queued' }]), true);
    assert.equal(diskBusy([], [{ status: 'ready' }, { status: 'converting' }]), true);
  });
  it('ignores photo uploads (they run one at a time anyway) and finished or failed work', () => {
    assert.equal(diskBusy([{ state: 'uploading', photos: true }, { state: 'done' }, { state: 'failed' }, { state: 'cancelled' }],
      [{ status: 'ready' }, { status: 'failed' }]), false);
  });
});
