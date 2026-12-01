import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { markdownToHtml, slug } from '../../tools/guide/markdown.js';

describe('guide markdown', () => {
  it('makes headings with ids from their text (accents kept, spaces to dashes) and lists the sections', () => {
    const r = markdownToHtml('# Návod\n\n## Účty a prihlásenie\n\ntext\n\n## Kôš');
    assert.match(r.html, /<h1>Návod<\/h1>/);
    assert.match(r.html, /<h2 id="účty-a-prihlásenie">Účty a prihlásenie<\/h2>/);
    assert.equal(r.title, 'Návod');
    assert.deepEqual(r.sections, [{ id: 'účty-a-prihlásenie', text: 'Účty a prihlásenie' }, { id: 'kôš', text: 'Kôš' }]);
    assert.equal(slug('Who drew what, and when'), 'who-drew-what-and-when');
  });

  it('joins the lines of a paragraph and formats bold, italic, code and links', () => {
    const { html } = markdownToHtml('A **bold** and *soft*\nline with `PL` and [a link](#kôš).');
    assert.equal(html, '<p>A <strong>bold</strong> and <em>soft</em> line with <code>PL</code> and <a href="#kôš">a link</a>.</p>');
  });

  it('escapes HTML, also inside code', () => {
    const { html } = markdownToHtml('a < b & `<x>`');
    assert.equal(html, '<p>a &lt; b &amp; <code>&lt;x&gt;</code></p>');
  });

  it('makes bulleted and numbered lists, an item running on over indented lines', () => {
    const { html } = markdownToHtml('- one\n  more\n- two\n\n1. first\n2. second');
    assert.equal(html, '<ul><li>one more</li><li>two</li></ul>\n<ol><li>first</li><li>second</li></ol>');
  });

  it('makes tables (the line under the head is skipped; an empty head gives no head row)', () => {
    const { html } = markdownToHtml('| Command | |\n|---|---|\n| `L` | line |');
    assert.equal(html, '<table><thead><tr><th>Command</th><th></th></tr></thead><tbody><tr><td><code>L</code></td><td>line</td></tr></tbody></table>');
    const bare = markdownToHtml('| | |\n|---|---|\n| a | b |').html;
    assert.equal(bare, '<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>');
  });

  it('makes a note from a > block', () => {
    const { html } = markdownToHtml('> Keep **one** raw scan.\n> Always.');
    assert.equal(html, '<blockquote><p>Keep <strong>one</strong> raw scan. Always.</p></blockquote>');
  });

  it('marks a master-only section: "(masters)" or "(hlavní)" at the end of a heading becomes a red tag', () => {
    const { html, sections } = markdownToHtml('## The bin (masters)\n\n## Kôš (hlavní)');
    assert.match(html, /<h2 id="the-bin">The bin <span class="who">masters<\/span><\/h2>/);
    assert.match(html, /<h2 id="kôš">Kôš <span class="who">hlavní<\/span><\/h2>/);
    assert.deepEqual(sections.map((s) => s.text), ['The bin', 'Kôš']);
  });
});
