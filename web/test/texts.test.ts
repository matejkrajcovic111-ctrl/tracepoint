import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { en, sk } from '../src/texts.ts';
import { localizeServerMessage } from '../src/servermsg.ts';

// Texts that are the same in both languages on purpose.
const SAME = new Set(['app.name', 'bin.daysShort', 'display.shape.paraboloid', 'display.color.rgb', 'display.edl', 'scans.kind.slam', 'panel.cad', 'photos.chooseTraj']);

describe('interface texts', () => {
  it('has a Slovak text for every English one', () => {
    const missing = Object.keys(en).filter((k) => !SAME.has(k) && !(k in sk));
    assert.deepEqual(missing, []);
  });

  it('has no Slovak text left in English (or the other way round)', () => {
    const same = Object.keys(en).filter((k) => !SAME.has(k) && sk[k as keyof typeof sk] === en[k as keyof typeof en]);
    assert.deepEqual(same, []);
  });
});

/** Every message the server can send the browser, with `${…}` filled in with a sample value. */
function serverMessages(): string[] {
  const root = path.resolve(import.meta.dirname, '../../server');
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { if (f.name !== 'test') walk(p); } else if (f.name.endsWith('.js')) files.push(p);
    }
  };
  walk(root);
  const out: string[] = [];
  const literal = /(['`])((?:(?!\1)[^\\\n]|\\.)*?)\1/g;
  for (const f of files) {
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      const code = line.trim();
      if (code.startsWith('//') || code.startsWith('*') || /console\.|log\(|throw new Error\(`?[a-z]/.test(code)) continue;
      for (const m of code.matchAll(literal)) {
        const text = m[2].replace(/\$\{[^}]*\}/g, '7').replace(/\\(.)/g, '$1');
        // Sentences meant for people: they end with a full stop or question mark and have a space.
        if (/^(tracepoint|7|[A-Z])[^]*[.?]$/.test(text) && /\s/.test(text) && !/^(SELECT|UPDATE|DELETE|INSERT|AND) /.test(text)) out.push(text);
      }
    }
  }
  return [...new Set(out)];
}

describe('server messages', () => {
  it('finds the server messages', () => {
    const all = serverMessages();
    assert.ok(all.length > 60, `found only ${all.length}`);
    assert.ok(all.includes('User name or password is wrong.'));
  });

  it('translates every server message to Slovak', () => {
    const untranslated = serverMessages().filter((m) => localizeServerMessage(m, 'sk') === m);
    assert.deepEqual(untranslated, []);
  });

  it('keeps names and numbers from the message', () => {
    assert.equal(localizeServerMessage('A layer named "obrubník" already exists.', 'sk'), 'Vrstva s názvom „obrubník“ už existuje.');
    assert.equal(localizeServerMessage('Your point numbers 10001–19999 are used up in this project.', 'sk'),
      'Vaše čísla bodov 10001–19999 sú v tomto projekte vyčerpané.');
    assert.equal(localizeServerMessage('Project name is required.', 'sk'), 'Názov projektu je povinný údaj.');
  });

  it('leaves English as it is, and unknown messages unchanged', () => {
    assert.equal(localizeServerMessage('User name or password is wrong.', 'en'), 'User name or password is wrong.');
    assert.equal(localizeServerMessage('Something brand new.', 'sk'), 'Something brand new.');
  });
});

describe('command hints', () => {
  it('name only tools that exist: no Line (L) and no Points on vertices (BV); Intersection (IN) is there', () => {
    for (const k of ['cad.ready', 'toolpanel.none'] as const) {
      for (const text of [en[k], sk[k]!]) {
        assert.doesNotMatch(text, /\bL\b|\bBV\b/, text);
        assert.match(text, /\bIN\b/, text);
      }
    }
  });
});

