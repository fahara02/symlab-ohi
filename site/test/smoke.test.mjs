// The site in headless Chromium: the board refuses without cords, takes a cord dragged into its
// jack, puts the line through with all five, survives a crash before an ack, fits a phone, and
// every document page opens. Every request must be one of the site's own files, and any console
// error fails the test. Run by site/test/container.sh, which installs Playwright; not by npm test.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { existsSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, "..", "_site");
const shots = process.env.OHI_SITE_SHOTS ?? join(here, "..", "_shots");
const require = createRequire(join(process.env.NODE_PATH ?? here, "noop.js"));
const { chromium } = require("playwright");

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".png": "image/png",
};

async function serve() {
  const server = createServer(async (request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, "http://x").pathname))
      .replace(/^[\\/]+/, "");
    const file = join(site, path === "" ? "index.html" : path);
    if (!file.startsWith(site) || !existsSync(file)) return response.writeHead(404).end();
    response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    return response.end(await readFile(file));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

/** A page that records console errors and every request that is not the site's own. */
async function open(browser, origin, path, options = {}) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const problems = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`page: ${error.message}`));
  page.on("request", (request) => {
    if (!request.url().startsWith(origin)) problems.push(`request: ${request.url()}`);
  });
  await page.goto(`${origin}/${path}`);
  return { page, problems, close: () => context.close() };
}

const kit = (page) => page.locator("#kit-count").textContent();

test("the exchange: refused, wired by hand, through, crashed, and on a phone", async () => {
  mkdirSync(shots, { recursive: true });
  const { origin, close } = await serve();
  const browser = await chromium.launch();
  try {
    const desk = await open(browser, origin, "index.html?speed=3",
      { viewport: { width: 1440, height: 1040 }, deviceScaleFactor: 1 });
    const { page } = desk;
    await page.locator('.jack[data-cord="identify"] .lamp.is-bad').waitFor();
    assert.match(await page.locator("#tape").textContent(), /Refused, 401/);
    assert.equal(await kit(page), "0 of 29");

    // A cord dragged from its rest into its jack.
    const plug = await page.locator('.plug[data-cord="identify"]').boundingBox();
    const hole = await page.locator('.jack[data-cord="identify"] .hole').boundingBox();
    await page.mouse.move(plug.x + plug.width / 2, plug.y + 6);
    await page.mouse.down();
    await page.mouse.move(hole.x + hole.width / 2, hole.y + hole.height / 2 + 4, { steps: 12 });
    await page.mouse.up();
    assert.equal(await page.locator('.jack[data-cord="identify"]').getAttribute("aria-pressed"),
      "true");
    assert.equal(await kit(page), "5 of 29");
    await page.locator('.jack[data-cord="authorise"] .lamp.is-bad').waitFor();

    // Authorise by a tap on its jack: the dictation opens; with no committer the hub holds.
    await page.locator('.jack[data-cord="authorise"]').click();
    await page.locator('.board[data-phase="open"]').waitFor();
    await page.waitForFunction(() => Number(document.getElementById("journal").textContent) >= 2);
    assert.equal(await page.locator("#ledger li:not(.empty)").count(), 0);
    await page.locator('.jack[data-cord="commit"] .lamp.is-wait').waitFor();

    // All five: the held events are stored, the sound is kept, and the line goes through.
    await page.locator("#all").click();
    await page.locator(".board.is-through").waitFor({ timeout: 20_000 });
    assert.equal(await kit(page), "29 of 29");
    await page.waitForFunction(() => document.querySelectorAll("#ledger li").length >= 4);
    assert.ok(await page.locator("#archive li:not(.empty)").count() >= 2);
    await page.locator('.tabs [aria-selected="true"]').waitFor();
    await page.waitForTimeout(900);
    for (const cord of ["identify", "authorise", "vocabulary", "commit", "archive"]) {
      const tip = await page.locator(`.plug[data-cord="${cord}"]`).boundingBox();
      const jack = await page.locator(`.jack[data-cord="${cord}"] .hole`).boundingBox();
      assert.ok(Math.abs(tip.y - (jack.y + jack.height / 2 - 2)) < 4, `${cord} hangs in its jack`);
    }
    await page.locator("#tab-commit").click();
    assert.equal(await page.locator("#code-commit").isVisible(), true);
    await page.screenshot({ path: join(shots, "lab-preview.jpg"), type: "jpeg", quality: 86 });
    await page.screenshot({ path: join(shots, "lab-desk.png") });

    // A crash between the transaction and the ack: given again, stored once.
    await page.locator("#crash").click();
    await page.locator("#ledger .again").first().waitFor({ timeout: 20_000 });
    const seqs = await page.locator("#ledger li:not(:has(.again)) .seq").allTextContents();
    assert.equal(new Set(seqs).size, seqs.length, "every seq stored once");
    await page.screenshot({ path: join(shots, "lab-full.png"), fullPage: true });
    assert.deepEqual(desk.problems, []);
    await desk.close();

    // A phone: nothing wider than the screen, and a tap plugs a cord in.
    const phone = await open(browser, origin, "index.html",
      { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await phone.page.locator('.jack[data-cord="identify"]').tap();
    assert.equal(await phone.page.locator('.jack[data-cord="identify"]')
      .getAttribute("aria-pressed"), "true");
    const wide = await phone.page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(wide <= 390, `the page is ${wide} px wide on a 390 px screen`);
    await phone.page.waitForTimeout(600);
    await phone.page.screenshot({ path: join(shots, "lab-phone.png") });
    assert.deepEqual(phone.problems, []);
    await phone.close();
  } finally {
    await browser.close();
    close();
  }
});

test("every document page opens with its title and the shared design", async () => {
  const { origin, close } = await serve();
  const browser = await chromium.launch();
  try {
    for (const name of ["host", "browser", "presets", "conformance", "demo", "design"]) {
      const doc = await open(browser, origin, `docs/${name}.html`,
        { viewport: { width: 1280, height: 900 } });
      assert.ok((await doc.page.locator("main h1").textContent()).length > 3, name);
      const font = await doc.page.evaluate(() => getComputedStyle(document.body).fontFamily);
      assert.match(font, /Libre Caslon/, name);
      if (name === "host") await doc.page.screenshot({ path: join(shots, "docs-host.png") });
      assert.deepEqual(doc.problems, [], name);
      await doc.close();
    }
  } finally {
    await browser.close();
    close();
  }
});
