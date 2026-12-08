// tools/release-notes.sh: one version's section of CHANGELOG.md, the notes of its GitHub release
// (.github/workflows/release.yml).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

const SCRIPT = path.resolve(import.meta.dirname, '../../tools/release-notes.sh');

describe('release notes from the changelog', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-notes-'));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, 'CHANGELOG.md');
  fs.writeFileSync(log, [
    '# Changelog', '', 'All notable changes.', '',
    '## 1.2.0 · 2026-12-08', '', '### Interface', '', '- Simpler.', '', '### Drawing', '', '- Intersection.', '', '',
    '## 1.1.0 · 2026-12-02', '', '- Shading.', '- ## not a heading', '',
    '## 1.0.0 · 2026-12-01', '', '- First.', '',
  ].join('\n'));
  const notes = (v, file = log) => execFileSync('bash', [SCRIPT, v, file], { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });

  it('gives the section of the version, without its heading and the blank lines around it', () => {
    assert.equal(notes('1.2.0'), '### Interface\n\n- Simpler.\n\n### Drawing\n\n- Intersection.\n');
    assert.equal(notes('1.1.0'), '- Shading.\n- ## not a heading\n');
  });

  it('takes the tag as well (v1.0.0), and the last section runs to the end', () => {
    assert.equal(notes('v1.0.0'), '- First.\n');
  });

  it('fails for a version the changelog does not have (no empty release notes)', () => {
    const r = spawnSync('bash', [SCRIPT, '9.9.9', log], { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
    assert.notEqual(r.status, 0);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /9\.9\.9/);
  });
});
