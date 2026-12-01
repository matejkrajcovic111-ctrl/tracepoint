// A scan shown in the view is loaded again when the server has a new version of its octree (re-encoded, cleaned).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reloadNeeded } from '../src/panels/scanreload.ts';

const scan = (convertedAt: string | null, status = 'ready') => ({ status, convertedAt });

test('a new version of a ready scan is reloaded', () => {
  assert.equal(reloadNeeded(scan('2026-11-27T10:00:00Z'), scan('2026-11-27T11:00:00Z')), true);
});

test('the same version is not reloaded', () => {
  assert.equal(reloadNeeded(scan('2026-11-27T10:00:00Z'), scan('2026-11-27T10:00:00Z')), false);
});

test('a scan that is not ready (yet) is not reloaded here', () => {
  assert.equal(reloadNeeded(scan('a'), scan('b', 'converting')), false);
  assert.equal(reloadNeeded(undefined, scan('b')), false);
});
