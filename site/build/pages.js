// The parts of the site the build writes: the front page's code panel, cut from the repository,
// and a page for each document, in the front page's design.

import { escapeHtml, render } from "./markdown.js";
import { CORD_NOTES, CORDS } from "../src/script.js";

export const REPOSITORY = "https://github.com/fahara02/symlab-ohi";

/** The documents published behind the front page, in the order of their menu. */
export const DOCS = [
  { source: "docs/demo.md", page: "demo.html", menu: "Run the demo" },
  { source: "docs/host.md", page: "host.html", menu: "The host binding" },
  { source: "docs/browser.md", page: "browser.html", menu: "The browser entry" },
  { source: "docs/presets.md", page: "presets.html", menu: "Presets" },
  { source: "docs/conformance.md", page: "conformance.html", menu: "The conformance kit" },
  { source: "DESIGN.md", page: "design.html", menu: "Design" },
];

const KEYWORDS = new Set(["import", "from", "export", "const", "let", "new", "async", "await",
  "return", "if", "else", "for", "of", "null", "true", "false", "function", "class", "throw"]);
const TOKEN = new RegExp([
  /(?<comment>\/\/[^\n]*|#[^\n!][^\n]*|#$)/.source,
  /(?<string>"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)/.source,
  /(?<number>\b\d[\d_]*(?:\.\d+)?\b)/.source,
  /(?<word>\b[A-Za-z_$][\w$]*\b)/.source,
].join("|"), "gm");

/** Code as HTML with spans for comments, strings, numbers and keywords. */
export function highlight(code, language = "js") {
  const shell = ["sh", "bash", "shell"].includes(language);
  const script = ["js", "ts", "javascript", "typescript", "mjs"].includes(language);
  if (!shell && !script) return escapeHtml(code);
  let out = "";
  let at = 0;
  for (const match of code.matchAll(TOKEN)) {
    const { comment, string, number, word } = match.groups;
    let kind = null;
    if (comment !== undefined) {
      const isShellComment = comment.startsWith("#");
      const startsLine = /(^|\s)$/.test(code.slice(0, match.index));
      if ((isShellComment && shell && startsLine) || (!isShellComment && script)) kind = "c";
    } else if (string !== undefined) kind = "s";
    else if (number !== undefined) kind = "n";
    else if (word !== undefined && script && KEYWORDS.has(word)) kind = "k";
    if (kind === null) continue;
    out += escapeHtml(code.slice(at, match.index));
    out += `<span class="t-${kind}">${escapeHtml(match[0])}</span>`;
    at = match.index + match[0].length;
  }
  return out + escapeHtml(code.slice(at));
}

const unescape = (html) => html.replaceAll("&quot;", "\"").replaceAll("&lt;", "<")
  .replaceAll("&gt;", ">").replaceAll("&amp;", "&");

/** Highlights every fenced block a rendered document holds. */
function highlightBlocks(html) {
  return html.replace(/<pre><code class="language-([\w+-]+)">([\s\S]*?)<\/code><\/pre>/g,
    (_, language, body) =>
      `<pre><code class="language-${language}">${highlight(unescape(body), language)}`
      + "</code></pre>");
}

/** The front page's code panel: a tab and the real code for each hook. */
export function codePanel(snippets) {
  const tabs = CORDS.map((hook, index) =>
    `<button type="button" role="tab" id="tab-${hook}" aria-controls="code-${hook}" `
    + `aria-selected="${index === 0}" data-hook="${hook}"><i></i>${hook}</button>`).join("\n");
  const panels = CORDS.map((hook, index) => {
    const snippet = snippets[hook];
    const href = `${REPOSITORY}/blob/main/${snippet.file}#L${snippet.first}`
      + (snippet.last > snippet.first ? `-L${snippet.last}` : "");
    const lines = snippet.last > snippet.first
      ? `lines ${snippet.first} to ${snippet.last}` : `line ${snippet.first}`;
    const within = snippet.within
      ? `<span class="within">inside <code>${escapeHtml(snippet.within)} … })</code></span>` : "";
    return `<figure class="snippet" role="tabpanel" id="code-${hook}" aria-labelledby="tab-${hook}"`
      + ` data-hook="${hook}"${index === 0 ? "" : " hidden"}>\n`
      + `<figcaption>${within}<a href="${href}">${escapeHtml(snippet.file)}, ${lines}</a>`
      + "</figcaption>\n"
      + `<pre><code class="language-js">${highlight(snippet.code)}</code></pre>\n`
      + `<p class="missing"><b>Left out:</b> ${escapeHtml(CORD_NOTES[hook].missing)}</p>\n`
      + "</figure>";
  }).join("\n");
  return `<div class="tabs" role="tablist" aria-label="The code for each hook">\n${tabs}\n</div>\n`
    + panels;
}

/** Where a link of a document goes on the site: a page of it, or the file in the repository. */
export function siteHref(href, source) {
  if (/^([a-z]+:|#)/i.test(href)) return href;
  const [path, hash = ""] = href.split("#");
  const parts = source.split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && part !== "") parts.push(part);
  }
  const target = parts.join("/");
  const doc = DOCS.find((entry) => entry.source === target);
  if (doc) return `${doc.page}${hash ? `#${hash}` : ""}`;
  const kind = /\.[a-z0-9]+$/i.test(target) ? "blob" : "tree";
  return `${REPOSITORY}/${kind}/main/${target}${hash ? `#${hash}` : ""}`;
}

/** The masthead every page shares; `base` leads from the page to the site's root. */
export function masthead(base) {
  return `<header class="masthead">
  <a class="home" href="${base}index.html"><img src="${base}logo.png" alt="" width="34" height="34"
    />Symlab <b>Ohi</b></a>
  <nav aria-label="Site">
    <a href="${base}docs/host.html">Docs</a>
    <a href="${REPOSITORY}">GitHub</a>
    <a href="https://fahara02.github.io/Symlab/">The Symlab game</a>
  </nav>
</header>`;
}

/** One document as a page of the site. */
export function docPage(doc, markdown) {
  const { html, headings } = render(markdown, { href: (href) => siteHref(href, doc.source) });
  const title = headings.find((heading) => heading.level === 1)?.html.replace(/<[^>]+>/g, "")
    ?? doc.menu;
  const menu = DOCS.map((entry) => `<li><a href="${entry.page}"`
    + `${entry === doc ? " aria-current=\"page\"" : ""}>${entry.menu}</a></li>`).join("\n");
  const contents = headings.filter((heading) => heading.level === 2)
    .map((heading) => `<li><a href="#${heading.id}">${heading.html}</a></li>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}: Symlab Ohi</title>
<meta name="description"
  content="${escapeHtml(doc.menu)}: the documents of Ohi, the Symlab speech framework." />
<link rel="icon" href="../logo.png" />
<link rel="stylesheet" href="../styles.css" />
<link rel="stylesheet" href="../docs.css" />
</head>
<body class="doc">
${masthead("../")}
<div class="doc-frame">
<nav class="doc-menu" aria-label="Documents">
<p class="plate">The documents</p>
<ul>
${menu}
</ul>
${contents ? `<p class="plate">On this page</p>\n<ul class="contents">\n${contents}\n</ul>` : ""}
</nav>
<main class="doc-body">
${highlightBlocks(html)}
<p class="source">From <a href="${REPOSITORY}/blob/main/${doc.source}">${doc.source}</a>.
Not certified; no claim of compliance with any standard.</p>
</main>
</div>
</body>
</html>
`;
}
