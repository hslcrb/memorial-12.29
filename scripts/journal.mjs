import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { marked, Renderer } from 'marked';

const repo = 'https://github.com/hslcrb/memorial-12.29';
const output = 'dist/development';
const pages = { 'development.md': '/development/', 'sources.md': '/development/sources/' };

// Keep GitHub's Markdown usable on its own, including links between the two pages.
function webPath(href) {
  if (/^(?:[a-z]+:|[/#])/i.test(href)) return href;
  const url = new URL(href, repo + '/blob/main/docs/');
  const path = url.pathname.split('/docs/').pop();
  if (Object.hasOwn(pages, path)) return pages[path] + url.search + url.hash;
  if (path.startsWith('images/')) return '/development/' + path + url.search + url.hash;
  return url.href;
}

class Journal extends Renderer {
  chapters = [];
  ids = new Set(['top', 'article', 'contents']);
  title = '';

  heading({ tokens, depth }) {
    const html = this.parser.parseInline(tokens);
    const label = html.replace(/<[^>]*>/g, '');
    const slug = label.toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-') || 'section';
    let id = slug;
    for (let n = 1; this.ids.has(id); n++) id = `${slug}-${n}`;
    this.ids.add(id);
    if (depth === 1) this.title = label;
    if (depth === 2) {
      this.chapters.push({ id, label: label.replace(/^\d+[.)]\s+/, '') });
    }
    return `<h${depth} id="${id}">${html}</h${depth}>\n`;
  }

  link(token) {
    return super.link({ ...token, href: webPath(token.href) });
  }

  image(token) {
    return super.image({ ...token, href: webPath(token.href) });
  }
}

function writePage(file, route) {
  const renderer = new Journal();
  const article = marked.parse(readFileSync('docs/' + file, 'utf8'), { renderer });
  const contents = renderer.chapters.map(({ id, label }) =>
    `<li><a href="#${id}">${label}</a></li>`).join('\n');
  const other = file === 'sources.md'
    ? '<a href="/development/">개발기</a>'
    : '<a href="/development/sources/">참고 자료</a>';
  const html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${renderer.title} · 12ㆍ29여객기참사 추모 공간 개발기</title>
  <link rel="icon" href="/development/ribbon-base.svg">
  <link rel="canonical" href="https://memorial1229.kr${route}">
  <link rel="stylesheet" href="/development/journal.css">
</head>
<body id="top">
  <a class="skip" href="#article">본문 바로가기</a>
  <header>
    <a class="mark" href="/" aria-label="12ㆍ29여객기참사 추모 공간으로">12.29</a>
    <nav aria-label="개발기 메뉴">${other}<a href="#contents">목차</a><a href="/">해안으로</a></nav>
  </header>
  <main>
    <article id="article" tabindex="-1">${article}</article>
    <nav id="contents" aria-label="목차" tabindex="-1">
      <h2>목차</h2>
      <ol>${contents}</ol>
      <div class="links">
        <a href="${repo}/blob/main/docs/${file}">원문 보기</a>
        <a href="${repo}/commits/main/">커밋 기록</a>
      </div>
    </nav>
  </main>
  <footer><a href="/">해안으로 돌아가기</a><a href="#top">맨 위로</a></footer>
</body>
</html>
`;
  mkdirSync('dist' + route, { recursive: true });
  writeFileSync('dist' + route + 'index.html', html);
}

for (const [file, route] of Object.entries(pages)) writePage(file, route);
copyFileSync('scripts/journal.css', output + '/journal.css');
copyFileSync('ribbon-base.svg', output + '/ribbon-base.svg');
if (existsSync('docs/images')) cpSync('docs/images', output + '/images', { recursive: true });

copyFileSync("LICENSES/three.txt", "dist/three-license.txt")
copyFileSync("LICENSES/NanumPenScript.txt", "dist/pen-license.txt")
