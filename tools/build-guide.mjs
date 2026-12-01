// Builds the in-app user guide from docs/guide/sk.md and en.md into <out>/guide-sk.html and guide-en.html
// (served at /navod and /guide, also without signing in). Run by `npm run build` after vite: node tools/build-guide.mjs dist
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { markdownToHtml } from './guide/markdown.js';

const root = new URL('..', import.meta.url);
const out = process.argv[2] ?? 'dist';
const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));

const LANGS = {
  sk: { file: 'guide-sk.html', path: '/navod', other: 'en', otherLabel: 'English', back: 'Späť do tracepointu', toc: 'Obsah' },
  en: { file: 'guide-en.html', path: '/guide', other: 'sk', otherLabel: 'Slovensky', back: 'Back to tracepoint', toc: 'Contents' },
};

const CSS = `
:root { --bg: #e4e4e4; --surface: #f4f4f4; --text: #1d1e20; --dim: #55585e; --line: #c9cacc; --accent: #1f6fc0; --master: #c4332b; color-scheme: light; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #1c1d1f; --surface: #26272a; --text: #e2e3e5; --dim: #a2a5ab; --line: #3a3b3f; --accent: #5aa9f0; --master: #e5534b; color-scheme: dark; }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.6 "Segoe UI", system-ui, sans-serif; }
header { position: sticky; top: 0; display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px;
  background: var(--surface); border-bottom: 1px solid var(--line); font-size: 12px; }
header img { width: 16px; height: 16px; }
header .ver { color: var(--dim); }
header .spacer { flex: 1; }
header a { color: var(--accent); text-decoration: none; }
.page { display: grid; grid-template-columns: 220px minmax(0, 760px); gap: 32px; max-width: 1040px; margin: 0 auto; padding: 20px 16px 64px; }
nav { position: sticky; top: 52px; align-self: start; font-size: 13px; max-height: calc(100vh - 72px); overflow: auto; }
nav b { display: block; margin-bottom: 6px; }
nav a { display: block; padding: 2px 0; color: var(--dim); text-decoration: none; }
nav a:hover { color: var(--accent); }
main { min-width: 0; }
h1 { font-size: 22px; margin: 0 0 8px; }
h2 { font-size: 17px; margin: 28px 0 8px; padding-top: 8px; border-top: 1px solid var(--line); scroll-margin-top: 44px; }
h3 { font-size: 14px; margin: 18px 0 6px; scroll-margin-top: 44px; }
p { margin: 0 0 10px; }
ul, ol { margin: 0 0 10px; padding-left: 22px; }
li { margin: 3px 0; }
a { color: var(--accent); }
code { font: 12px Consolas, "Cascadia Mono", monospace; background: var(--surface); border: 1px solid var(--line); border-radius: 2px; padding: 0 4px; }
table { border-collapse: collapse; margin: 0 0 12px; font-size: 13px; }
th, td { text-align: left; vertical-align: top; padding: 4px 10px; border: 1px solid var(--line); }
th { background: var(--surface); font-weight: 600; }
blockquote { margin: 0 0 12px; padding: 8px 12px; background: var(--surface); border-left: 3px solid var(--accent); }
blockquote p { margin: 0; }
.who { font-size: 11px; font-weight: 600; color: var(--master); border: 1px solid currentColor; border-radius: 2px; padding: 0 5px; margin-left: 6px; vertical-align: 2px; }
@media (max-width: 760px) { .page { grid-template-columns: 1fr; } nav { position: static; max-height: none; } }
`;

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

for (const [lang, o] of Object.entries(LANGS)) {
  const md = readFileSync(new URL(`docs/guide/${lang}.md`, root), 'utf8');
  const { html, title, sections } = markdownToHtml(md);
  const other = LANGS[o.other];
  const page = `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · tracepoint</title>
<link rel="icon" href="/favicon.svg">
<style>${CSS}</style>
</head>
<body>
<header><img src="/favicon.svg" alt=""><b>tracepoint</b><span class="ver">v${esc(version)}</span><span class="spacer"></span>
<a href="${other.path}" hreflang="${o.other}">${o.otherLabel}</a><span class="ver">·</span><a href="/">${o.back}</a></header>
<div class="page">
<nav><b>${o.toc}</b>${sections.map((s) => `<a href="#${esc(s.id)}">${esc(s.text)}</a>`).join('')}</nav>
<main>
${html}
</main>
</div>
</body>
</html>
`;
  writeFileSync(join(out, o.file), page);
  console.log(`${o.file}: ${sections.length} sections`);
}
