// An emulated browser tab for the end-to-end tests: Shruti's Maya runs shruti-browser's own page
// and worker modules in Node.js (Web Locks, IndexedDB, a shared worker) and plays an Ison-style
// capture of synthetic speech. Maya finds the browser package beside its own folder, so the three
// installed packages are copied into that layout first (or SHRUTI_REPO names a Shruti clone).

import { cpSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const MODULES = path.resolve(here, "..", "..", "..", "node_modules", "@fhr-den");
const LAYOUT = {
  "shruti-maya": "symlab-shruti-maya",
  "shruti-browser": "symlab-shruti-browser",
  "shruti-client": "symlab-shruti-client",
};

/** Maya's modules: `{ Browser, seeded, speech, phrases, cleanUp }`. */
export async function loadMaya() {
  let root;
  let cleanUp = () => {};
  if (process.env.SHRUTI_REPO) root = path.join(process.env.SHRUTI_REPO, "npm");
  else {
    root = mkdtempSync(path.join(tmpdir(), "ohi-maya-"));
    for (const [folder, name] of Object.entries(LAYOUT)) {
      cpSync(realpathSync(path.join(MODULES, name)), path.join(root, folder), { recursive: true });
    }
    cleanUp = () => rmSync(root, { recursive: true, force: true });
  }
  const load = (file) => import(pathToFileURL(path.join(root, "shruti-maya", "src", file)).href);
  const { Browser } = await load("browser.js");
  const { seeded } = await load("prng.js");
  const { speech, phrases } = await load("sound.js");
  return { Browser, seeded, speech, phrases, cleanUp };
}

/**
 * A browser profile on the hub at `hubUrl` and one tab of it. Resolves with `{ browser, tab,
 * engine, notes }`: `engine` is the tab's own shruti-browser module, for createOhiWith.
 */
export async function openTab(maya, { hubUrl, cutting, owner }) {
  const notes = [];
  const run = {
    hub: { kind: "real", url: hubUrl, WebSocket: globalThis.WebSocket, token: undefined },
    cutting,
    profile: "dictation",
    observe: (entry) => notes.push(entry),
  };
  const browser = await new maya.Browser(run, { name: "ohi" }).start();
  const tab = await browser.openTab("A", { owner });
  return { browser, tab, engine: tab.engine, notes };
}
