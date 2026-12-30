// Builds the site: the front page (site/src) with its code panel cut from the repository, and the
// documents as pages behind it. No dependency but Node.
//
//   node site/build.js                 writes site/_site
//   node site/build.js --out <folder>  writes there instead

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { codePanel, DOCS, docPage, masthead } from "./build/pages.js";
import { readSnippets } from "./build/snippets.js";

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(here, "..");
const PANEL_MARK = "<!-- code panel: written by site/build.js -->";
const MASTHEAD_MARK = "<!-- masthead: written by site/build.js -->";

/** The front page's HTML, with the masthead and the code panel put in. */
export function frontPage(root = ROOT) {
  const source = readFileSync(join(root, "site", "src", "index.html"), "utf8");
  for (const mark of [PANEL_MARK, MASTHEAD_MARK]) {
    if (!source.includes(mark)) throw new Error(`site/src/index.html has no "${mark}"`);
  }
  return source.replace(MASTHEAD_MARK, masthead(""))
    .replace(PANEL_MARK, codePanel(readSnippets(root)));
}

/** Writes the whole site into `out`; returns the pages written, relative to it. */
export function buildSite(out, root = ROOT) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(join(root, "site", "src"), out, { recursive: true });
  const written = ["index.html"];
  writeFileSync(join(out, "index.html"), frontPage(root));
  mkdirSync(join(out, "docs"), { recursive: true });
  for (const doc of DOCS) {
    const markdown = readFileSync(join(root, doc.source), "utf8");
    writeFileSync(join(out, "docs", doc.page), docPage(doc, markdown));
    written.push(`docs/${doc.page}`);
  }
  writeFileSync(join(out, ".nojekyll"), "");
  return written;
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  const flag = process.argv.indexOf("--out");
  const out = flag > 0 ? resolve(process.argv[flag + 1] ?? "") : join(here, "_site");
  if (flag > 0 && !process.argv[flag + 1]) {
    console.error("usage: node site/build.js [--out <folder>]");
    process.exit(2);
  }
  const pages = buildSite(out);
  if (!existsSync(join(out, "index.html"))) throw new Error(`${out}: no index.html was written`);
  console.log(`${out}: ${pages.length} pages`);
}
