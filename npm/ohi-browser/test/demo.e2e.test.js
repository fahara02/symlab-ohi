// End to end: ohi-browser in an emulated tab, over the demo's real hub (shruti-server with the
// scripted recognisers), the demo's binding (hooks, committer, sound sink), and a fake capture of
// synthetic speech. Needs SHRUTI_SERVER (shruti-server 1.1.0-rc.9).

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createOhiWith } from "../src/ohi.js";
import { PRESETS } from "../src/presets.js";
import { freePort, startDemo } from "../../../examples/demo/run.js";
import { loadMaya, openTab } from "./maya-tab.js";

const SERVER = process.env.SHRUTI_SERVER;
const skip = SERVER ? false : "SHRUTI_SERVER is not set";
const RATE = 16_000;
const TEXTS = readFileSync(new URL("../../../examples/demo/server.toml", import.meta.url), "utf8")
  .split("\n")
  .map((line) => /^\s*"([a-z ]+)",?$/.exec(line)?.[1])
  .filter(Boolean);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${what}`);
}

let demo;
let maya;
let dataDir;

before(async () => {
  if (skip) return;
  dataDir = mkdtempSync(path.join(tmpdir(), "ohi-demo-"));
  const [hubPort, adminPort, bindingPort] = [await freePort(), await freePort(), await freePort()];
  demo = await startDemo({ binary: SERVER, dataDir, hubPort, adminPort, bindingPort });
  maya = await loadMaya();
});

after(async () => {
  await demo?.stop();
  maya?.cleanUp();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

/** Ohi in a fresh emulated tab, and one dictation of `preset` opened through the binding. */
async function ohiTab(preset, note) {
  const cutting = PRESETS[preset].cutting;
  const { browser, tab, engine } = await openTab(maya, {
    hubUrl: demo.hubUrl,
    cutting,
    owner: "person-demo",
  });
  const ohi = await createOhiWith(engine, {
    hubUrl: demo.hubUrl,
    transport: "ws",
    ticket: () => demo.binding.ticket(),
    dictationFor: (target) => demo.binding.dictationFor(target),
    person: { id: "person-demo" },
    preset,
    nadi: { traceparent: true, stats: true },
  });
  const dictation = await ohi.open({ note, profile: PRESETS[preset].profile });
  const seen = { status: [], phrases: [], segments: [], marks: [], live: [], readiness: [] };
  dictation.onStatus((status) => seen.status.push(status.key));
  dictation.onPhrase((phrase) => seen.phrases.push(phrase));
  dictation.onSegment((segment) => seen.segments.push(segment));
  dictation.onCaptureMark((mark) => seen.marks.push(mark));
  dictation.onLiveWords((live) => seen.live.push(live));
  dictation.onReadiness((readiness) => seen.readiness.push(readiness));
  return { browser, tab, ohi, dictation, seen };
}

/** Synthetic speech: phrases of tones under an envelope, with pauses; no recording. */
function talk(seed, ms) {
  const rand = maya.seeded(seed);
  const plan = maya.phrases(rand, ms, { speechMs: [1_800, 3_000], pauseMs: [800, 1_200] });
  return maya.speech(rand, plan);
}

// covers: REQ-OHI-BROWSER-015, REQ-OHI-BROWSER-016
test("dictation: words, a lost microphone, each phrase stored once", { skip }, async () => {
  const { browser, tab, ohi, dictation, seen } = await ohiTab("dictation", "e2e-dictation");
  try {
    await until(() => dictation.state().kind === "editing", 10_000, "the dictation to be ready");
    const sound = talk(11, 14_000);
    const marks = [{ at: 7 * RATE, mark: { type: "micLost", why: "muted" }, pauseMs: 300 }];
    const capture = await tab.speak({ handle: dictation }, sound.samples, { speed: 2, marks });
    await until(() => seen.status.includes("micLost"), 15_000, "the lost microphone in the status");
    await until(() => !capture.live, 20_000, "the capture to end");
    await dictation.synced();
    await until(() => {
      const last = seen.readiness.at(-1);
      return seen.phrases.length >= 2 && last && last.beingHeard === 0 && last.awaited === 0;
    }, 30_000, "every part to be heard");

    assert.ok(seen.status.includes("speaking"), `statuses ${seen.status.join(",")}`);
    assert.ok(seen.marks.some((m) => m.type === "micLost"), "the page heard Ison's mark");
    for (const phrase of seen.phrases) assert.ok(TEXTS.includes(phrase.text), phrase.text);
    const segment = seen.segments.find((s) => s.after === "micLost");
    assert.ok(segment, `segments ${JSON.stringify(seen.segments)}`);
    assert.equal(segment.why, "muted");
    assert.equal(seen.readiness.at(-1).missing, 0);
    assert.equal(dictation.describe().notices.some((n) => n.key === "missing"), false);

    // The binding's committer stores each phrase once, the same ones the page saw.
    const id = dictation.dictationId;
    const phraseSeqs = seen.phrases.map((p) => p.seq).sort((a, b) => a - b);
    const stored = () =>
      demo.binding.commits
        .filter((c) => c.dictationId === id && c.event?.kind === "phrase")
        .map((c) => c.seq)
        .sort((a, b) => a - b);
    await until(() => stored().length >= phraseSeqs.length, 15_000, "the phrases to be stored");
    assert.deepEqual(stored(), phraseSeqs);
  } finally {
    await ohi.close().catch(() => {});
    browser.close();
  }
});

// covers: REQ-OHI-BROWSER-015
test("conversation over the hub: labels, each heard part's sound archived", { skip }, async () => {
  const { browser, tab, ohi, dictation, seen } = await ohiTab("conversation", "e2e-conversation");
  try {
    await until(() => dictation.state().kind === "editing", 10_000, "the dictation to be ready");
    const sound = talk(12, 16_000);
    const capture = await tab.speak({ handle: dictation }, sound.samples, { speed: 2 });
    await dictation.label("speaker-a"); // who speaks, from here on
    await until(() => !capture.live, 20_000, "the capture to end");
    await dictation.synced();
    await until(() => {
      const last = seen.readiness.at(-1);
      return seen.phrases.length >= 1 && last && last.beingHeard === 0 && last.awaited === 0;
    }, 30_000, "every part to be heard");
    const labels = seen.phrases.map((p) => p.label ?? null);
    assert.ok(labels.includes("speaker-a"), `labels ${labels.join(",")}`);
    const id = dictation.dictationId;
    await until(
      () => demo.binding.sounds.filter((s) => s.dictationId === id).length >= seen.phrases.length,
      20_000,
      "the sound of each heard part",
    );
    for (const kept of demo.binding.sounds.filter((s) => s.dictationId === id)) {
      assert.equal(readFileSync(kept.file).subarray(0, 4).toString("ascii"), "RIFF", kept.file);
    }
  } finally {
    await ohi.close().catch(() => {});
    browser.close();
  }
});
