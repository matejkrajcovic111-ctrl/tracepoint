import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findDuplicate } from '../src/scandupes.ts';

const scans = [
  { name: 'motesice2311-2_2026-11-23-112219', sourceFiles: [{ name: 'classified.las', bytes: 900 }] },
  { name: 'P1_SJTSK', sourceFiles: [{ name: 'P1_SJTSK.laz', bytes: 50 }] },
];

describe('findDuplicate', () => {
  it('finds a scan of the same name, in any case and spacing', () => {
    assert.deepEqual(findDuplicate(scans, ' MOTESICE2311-2_2026-11-23-112219 ', []), { scan: 'motesice2311-2_2026-11-23-112219', file: null });
  });
  it('finds the same file (name and size) under another scan name', () => {
    assert.deepEqual(findDuplicate(scans, 'new', [{ name: 'P1_SJTSK.laz', size: 50 }]), { scan: 'P1_SJTSK', file: 'P1_SJTSK.laz' });
  });
  it('lets a different scan through (same file name, other size: e.g. every cleaned.las)', () => {
    assert.equal(findDuplicate(scans, 'motesice2311-3', [{ name: 'classified.las', size: 901 }]), null);
    assert.equal(findDuplicate(scans, '', []), null);
  });
});
