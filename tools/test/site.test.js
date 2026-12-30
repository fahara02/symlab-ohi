// Tests of the site (site/): the code panel is the repository's own code, the conformance lamps
// are the kit's checks, the documents link to each other, and the simulated hub refuses, waits
// and catches up as the real one does.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { buildSite, frontPage } from "../../site/build.js";
import { DOCS, siteHref } from "../../site/build/pages.js";
import { readSnippets, SNIPPETS } from "../../site/build/snippets.js";
import { Exchange, parseLine, heard } from "../../site/src/exchange.js";
import { CHECKS, CORDS, SCRIPT } from "../../site/src/script.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
const text = (html) => html.replace(/<[^>]+>/g, "").replaceAll("&quot;", "\"")
  .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

test("every hook's snippet is cut from its file, whole", () => {
  const snippets = readSnippets(root);
  assert.deepEqual(Object.keys(snippets), CORDS);
  for (const [hook, snippet] of Object.entries(snippets)) {
    const source = readFileSync(join(root, snippet.file), "utf8").split(/\r?\n/);
    const lines = source.slice(snippet.first - 1, snippet.last);
    assert.ok(lines[0].trim().startsWith(SNIPPETS[hook].from), hook);
    assert.equal(snippet.code.split("\n").length, lines.length, hook);
    snippet.code.split("\n").forEach((line, index) => assert.ok(lines[index].endsWith(line), hook));
  }
  assert.match(snippets.identify.code, /tickets\.delete\(token\)/);
  assert.match(snippets.commit.code, /new Committer\(\{[\s\S]*\}\)\.run\(/);
  assert.match(snippets.archive.code, /^const sink = soundSink\(\{[\s\S]*\}\);$/);
});

test("the front page shows exactly the code of the repository", () => {
  const page = frontPage(root);
  const snippets = readSnippets(root);
  for (const hook of CORDS) {
    const panel = new RegExp(`id="code-${hook}"[\\s\\S]*?<pre><code[^>]*>([\\s\\S]*?)</code></pre>`)
      .exec(page);
    assert.ok(panel, hook);
    assert.equal(text(panel[1]), snippets[hook].code, hook);
  }
  assert.doesNotMatch(page, /written by site\/build\.js/);
});

test("the lamps are the conformance kit's checks, all 29", () => {
  const folder = join(root, "npm", "ohi-conformance", "src");
  const found = new Set();
  for (const file of readdirSync(folder)) {
    const source = readFileSync(join(folder, file), "utf8");
    for (const [, id] of source.matchAll(/"([HSC](?:0[1-9]|1[0-3]))\b/g)) found.add(id);
  }
  const shown = new Set(CHECKS.map((check) => check.id.replace(/-.*/, "")));
  assert.deepEqual([...shown].sort(), [...found].sort());
  assert.equal(CHECKS.length, 29);
  for (const check of CHECKS) assert.ok(check.needs.every((cord) => CORDS.includes(cord)));
});

test("the documents link to their pages, and the rest to the repository", () => {
  assert.equal(siteHref("conformance.md", "docs/host.md"), "conformance.html");
  assert.equal(siteHref("browser.md#setting-up", "docs/demo.md"), "browser.html#setting-up");
  assert.equal(siteHref("docs/demo.md", "README.md"), "demo.html");
  assert.equal(siteHref("../DESIGN.md", "docs/host.md"), "design.html");
  assert.equal(siteHref("CONTRIBUTING.md", "DESIGN.md"),
    "https://github.com/fahara02/symlab-ohi/blob/main/CONTRIBUTING.md");
  assert.equal(siteHref("../examples", "docs/demo.md"),
    "https://github.com/fahara02/symlab-ohi/tree/main/examples");
  assert.equal(siteHref("https://example.test/a", "docs/demo.md"), "https://example.test/a");
});

test("the build writes the front page and a page per document", () => {
  const out = mkdtempSync(join(tmpdir(), "ohi-site-"));
  try {
    const pages = buildSite(out, root);
    assert.deepEqual(pages, ["index.html", ...DOCS.map((doc) => `docs/${doc.page}`)]);
    const host = readFileSync(join(out, "docs", "host.html"), "utf8");
    assert.match(host, /<h1 id="the-host-binding-fhr-denohi-host">/);
    assert.match(host, /href="conformance.html"/);
    assert.doesNotMatch(host, /href="(?!https:)[^"]*\.md[#"]/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------------ the simulated hub

function run(exchange, ms) {
  const seen = [];
  const off = exchange.on((event) => seen.push(event));
  exchange.advance(ms);
  off();
  return seen;
}

test("a script line keeps its terms and the guesses made without a vocabulary", () => {
  const line = parseLine(SCRIPT[1]);
  assert.equal(line.speaker, 1);
  const right = heard(line, true).map((segment) => segment.text).join("");
  const wrong = heard(line, false).map((segment) => segment.text).join("");
  assert.equal(right, "Present: Ines Halvorsen, Tomas Brekke and the facilities team.");
  assert.equal(wrong, "Present: Ines Hal Versen, Tomas Brecky and the facilities team.");
});

test("without identify, then authorise, the hub refuses and waits for the cord", () => {
  const exchange = new Exchange();
  exchange.ring();
  let seen = run(exchange, 2000);
  assert.equal(exchange.phase, "blocked");
  assert.equal(exchange.waiting, "identify");
  assert.ok(seen.some((event) => event.type === "blocked" && event.cord === "identify"));
  exchange.wire("identify", true);
  seen = run(exchange, 2000);
  assert.equal(exchange.waiting, "authorise");
  exchange.wire("authorise", true);
  run(exchange, 2000);
  assert.equal(exchange.phase, "open");
});

test("without commit and archive the hub holds everything; plugged in, it catches up once", () => {
  const exchange = new Exchange();
  exchange.wire("identify", true);
  exchange.wire("authorise", true);
  exchange.ring();
  run(exchange, 12_000);
  assert.ok(exchange.journal.length >= 3);
  assert.equal(exchange.spool.length, exchange.journal.length);
  assert.equal(exchange.ledger.length, 0);
  assert.ok(exchange.journal[0].said.length > 0);
  exchange.wire("commit", true);
  exchange.wire("archive", true);
  run(exchange, 60_000);
  assert.equal(exchange.phase, "done");
  const seqs = exchange.ledger.map((event) => event.seq);
  assert.deepEqual(seqs, seqs.map((_, index) => index + 1));
  assert.equal(exchange.ledger.filter((event) => event.kind === "phrase").length, SCRIPT.length);
  assert.equal(exchange.archive.length, SCRIPT.length);
  const missed = exchange.ledger.flatMap((event) => event.said ?? [])
    .filter((segment) => segment.missed);
  assert.ok(missed.length > 0, "without a vocabulary the names are guessed");
});

test("a crash before the ack gives the events again, and they are stored once", () => {
  const exchange = new Exchange();
  for (const cord of CORDS) exchange.wire(cord, true);
  exchange.ring();
  const before = run(exchange, 8000);
  assert.ok(exchange.crash());
  const seen = [...before, ...run(exchange, 60_000)];
  assert.ok(seen.some((event) => event.type === "crash"));
  assert.ok(seen.some((event) => event.type === "skipped"));
  assert.ok(seen.some((event) => event.type === "through"));
  const seqs = exchange.ledger.map((event) => event.seq);
  assert.equal(new Set(seqs).size, seqs.length);
  assert.equal(exchange.phase, "done");
  const missed = exchange.ledger.flatMap((event) => event.said ?? [])
    .filter((segment) => segment.missed);
  assert.equal(missed.length, 0, "with a vocabulary every name is heard");
});
