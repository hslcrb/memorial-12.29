import { readFileSync } from "node:fs";
import { marked, Renderer, type Tokens } from "marked";

const repo = "https://github.com/hslcrb/memorial-12.29";
import "./journal.css";
const pages: Record<string, string> = {
  "development.md": "/development/",
  "sources.md": "/development/sources/",
};

// Keep GitHub's Markdown usable on its own, including links between the two pages.
function webPath(href: string) {
  if (/^(?:[a-z]+:|[/#])/i.test(href)) return href;
  const url = new URL(href, repo + "/blob/main/docs/");
  const path = url.pathname.split("/docs/").pop()!;
  if (Object.hasOwn(pages, path)) return pages[path] + url.search + url.hash;
  if (path.startsWith("images/"))
    return "/development/" + path + url.search + url.hash;
  return url.href;
}

class Journal extends Renderer {
  chapters: { id: string; label: string }[] = [];
  ids = new Set(["top", "article", "contents"]);
  title = "";

  heading({ tokens, depth }: Tokens.Heading) {
    const html = this.parser.parseInline(tokens);
    const label = html.replace(/<[^>]*>/g, "");
    const slug =
      label
        .toLowerCase()
        .replace(/[^\p{L}\p{N}_ -]/gu, "")
        .replaceAll(" ", "-") || "section";
    let id = slug;
    for (let n = 1; this.ids.has(id); n++) id = `${slug}-${n}`;
    this.ids.add(id);
    if (depth === 1) this.title = label;
    if (depth === 2) {
      this.chapters.push({ id, label: label.replace(/^\d+[.)]\s+/, "") });
    }
    return `<h${depth} id="${id}">${html}</h${depth}>\n`;
  }

  link(token: Tokens.Link) {
    return super.link({ ...token, href: webPath(token.href) });
  }

  image(token: Tokens.Image) {
    return super.image({ ...token, href: webPath(token.href) });
  }
}

// Only the tracked project Markdown is parsed. Visitor entries never flow here.
export default function JournalPage({
  file,
}: {
  file: "development.md" | "sources.md";
}) {
  const renderer = new Journal();
  const article = marked.parse(readFileSync("docs/" + file, "utf8"), {
    renderer,
    async: false,
  });
  return (
    <>
      <a className="skip" href="#article">
        본문 바로가기
      </a>
      <header>
        <a
          className="mark"
          href="/"
          aria-label="12ㆍ29여객기참사 추모 공간으로"
        >
          12.29
        </a>
        <nav aria-label="개발기 메뉴">
          {file === "sources.md" ? (
            <a href="/development/">개발기</a>
          ) : (
            <a href="/development/sources/">참고 자료</a>
          )}
          <a href="#contents">목차</a>
          <a href="/">해안으로</a>
        </nav>
      </header>
      <main>
        <article
          id="article"
          tabIndex={-1}
          dangerouslySetInnerHTML={{ __html: article }}
        />
        <nav id="contents" aria-label="목차" tabIndex={-1}>
          <h2>목차</h2>
          <ol>
            {renderer.chapters.map(({ id, label }) => (
              <li key={id}>
                <a href={"#" + id}>{label}</a>
              </li>
            ))}
          </ol>
          <div className="links">
            <a href={repo + "/blob/main/docs/" + file}>원문 보기</a>
            <a href={repo + "/commits/main/"}>커밋 기록</a>
          </div>
        </nav>
      </main>
      <footer>
        <a href="/">해안으로 돌아가기</a>
        <a href="#top">맨 위로</a>
      </footer>
    </>
  );
}
