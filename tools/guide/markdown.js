// The user guide's Markdown (docs/guide/*.md) to HTML, for the in-app guide pages (tools/build-guide.mjs).
// Only what the guide uses: # headings, paragraphs, - and 1. lists, | tables |, > notes, **bold**, *italic*,
// `code` and [links](…). Everything else is plain text, HTML-escaped.

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A heading's id: lower case, accents kept (browsers handle them in #links), runs of other characters to one dash. */
export function slug(text) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
}

/** Bold, italic, code and links inside one block of text (escaped first; code is not formatted further). */
function inline(text) {
  const parts = text.split(/(`[^`]*`)/);
  return parts.map((p, i) => {
    if (i % 2) return `<code>${esc(p.slice(1, -1))}</code>`;
    return esc(p)
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*\s][^*]*)\*/g, '<em>$1</em>');
  }).join('');
}

const WHO = /\s+\((masters|hlavní)\)$/;
const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

/**
 * @param {string} md
 * @returns {{ html: string, title: string, sections: { id: string, text: string }[] }}
 */
export function markdownToHtml(md) {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  const sections = [];
  let title = '';
  let i = 0;
  const isBlockStart = (l) => /^(#{1,3} |[-*] |\d+\. |\||> )/.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const hm = /^(#{1,3}) (.*)$/.exec(line);
    if (hm) {
      const level = hm[1].length;
      let text = hm[2].trim();
      const who = WHO.exec(text);
      if (who) text = text.slice(0, who.index);
      const tag = who ? ` <span class="who">${esc(who[1])}</span>` : '';
      if (level === 1) { title ||= text; out.push(`<h1>${inline(text)}${tag}</h1>`); }
      else {
        const id = slug(text);
        if (level === 2) sections.push({ id, text });
        out.push(`<h${level} id="${esc(id)}">${inline(text)}${tag}</h${level}>`);
      }
      i++;
      continue;
    }
    if (line.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++]);
      const head = cells(rows[0]);
      const body = rows.slice(rows[1] && /^\|[\s|:-]+\|?$/.test(rows[1]) ? 2 : 1).map(cells);
      const thead = head.some((c) => c) ? `<thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead>` : '';
      out.push(`<table>${thead}<tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (line.startsWith('> ')) {
      const text = [];
      while (i < lines.length && lines[i].startsWith('>')) text.push(lines[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote><p>${inline(text.join(' '))}</p></blockquote>`);
      continue;
    }
    const lm = /^([-*]|\d+\.) /.exec(line);
    if (lm) {
      const ordered = /\d/.test(lm[1]);
      const items = [];
      while (i < lines.length) {
        const m = /^([-*]|\d+\.) (.*)$/.exec(lines[i]);
        if (m && /\d/.test(m[1]) === ordered) { items.push(m[2]); i++; continue; }
        if (items.length && /^\s+\S/.test(lines[i])) { items[items.length - 1] += ` ${lines[i].trim()}`; i++; continue; }
        break;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join('')}</${tag}>`);
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) para.push(lines[i++].trim());
    out.push(`<p>${inline(para.join(' '))}</p>`);
  }
  return { html: out.join('\n'), title, sections };
}
