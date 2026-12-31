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

/** Maya's modules: `{ Browser, Capture, seeded, speech, phrases, cleanUp }`. */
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
  const { Browser, Capture } = await load("browser.js");
  const { seeded } = await load("prng.js");
  const { speech, phrases } = await load("sound.js");
  return { Browser, Capture, seeded, speech, phrases, cleanUp };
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

const RATE = 16_000;

/**
 * A call client's audio track over synthetic speech: the sound plays on from the first capture,
 * `speed` times real time, whether anyone captures it or not (muted time is not captured, as on
 * a real call). `enabled = false` mutes it; `end()` is the participant leaving.
 */
export class CallTrack extends EventTarget {
  constructor(samples, speed = 2) {
    super();
    this.kind = "audio";
    this.enabled = true;
    this.readyState = "live";
    this.samples = samples;
    this.speed = speed;
    this.startedAt = null;
  }

  /** The sample the call is at now. */
  position() {
    this.startedAt ??= Date.now();
    const at = Math.floor(((Date.now() - this.startedAt) * this.speed * RATE) / 1000);
    return Math.min(this.samples.length, at);
  }

  end() {
    this.readyState = "ended";
    this.dispatchEvent(new Event("ended"));
  }
}

/**
 * Ison's startCapture for a tab of Maya: Maya's Ison-style capture (frames with segments, as
 * Ison 1.4 sends) of a CallTrack from where the call is. The track ending gives Ison's micLost
 * "ended" mark at the last sample, then its end.
 */
export function fakeIson(maya, tab) {
  return async (track, { sink }) => {
    const capture = new maya.Capture(tab, track.samples, {
      speed: track.speed,
      from: track.position(),
      to: track.samples.length,
      endWhenDone: true,
      marks: [],
    });
    let settle;
    const done = new Promise((resolve) => {
      settle = resolve;
    });
    for (const name of ["end", "halt"]) {
      const own = capture[name].bind(capture);
      capture[name] = (...args) => {
        own(...args);
        settle();
      };
    }
    const ended = () => {
      if (!capture.live) return;
      capture.markNow({ mark: { type: "micLost", why: "ended" } });
      capture.end();
    };
    track.addEventListener("ended", ended);
    done.then(() => track.removeEventListener("ended", ended));
    capture.attach(sink);
    capture.start();
    return {
      contextRate: RATE,
      done,
      capture,
      stop: async () => {
        capture.stop();
        return done;
      },
    };
  };
}
