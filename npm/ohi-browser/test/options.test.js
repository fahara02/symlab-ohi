import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PRESETS, resolvePreset } from "../src/presets.js";
import { HUBS, hubSettings, journalOptions, nadiSettings, plan } from "../src/bridge.js";
import { baseOptions } from "./fake-engine.js";

/** shruti-browser's checkCutPolicy: from SHRUTI_REPO (a clone), else the installed package. */
async function cutChecker() {
  const repo = process.env.SHRUTI_REPO;
  const file = repo && path.join(repo, "npm", "shruti-browser", "src", "cut.js");
  if (file && existsSync(file)) return (await import(pathToFileURL(file).href)).checkCutPolicy;
  try {
    return (await import("@fhr-den/symlab-shruti-browser")).checkCutPolicy;
  } catch {
    return null;
  }
}

// covers: REQ-OHI-BROWSER-001
test("each preset names its profile, role and cut policy; older names still read", () => {
  assert.deepEqual(Object.keys(PRESETS), ["dictation", "conversation", "hold-to-talk"]);
  assert.equal(resolvePreset().name, "dictation");
  assert.equal(resolvePreset("conversation").profile, "conversation");
  assert.equal(resolvePreset("conversation").cutting.voicedRule, "share");
  assert.equal(resolvePreset("dictation").cutting.voicedRule, undefined);
  assert.equal(resolvePreset("holdToTalk"), PRESETS["hold-to-talk"]);
  assert.equal(PRESETS["hold-to-talk"].profile, "hold");
  const own = resolvePreset({ profile: "notes", role: "editor", cutting: "engine" });
  assert.deepEqual(
    { ...own },
    { name: "custom", profile: "notes", role: "editor", cutting: "engine" },
  );
  const bare = resolvePreset({
    minPartMs: 1000,
    breathMs: 500,
    longPauseMs: 900,
    softMaxMs: 4000,
    hardMaxMs: 6000,
  });
  assert.equal(bare.cutting.minPartMs, 1000);
  assert.throws(() => resolvePreset("lecture"), /no preset named lecture/);
  assert.throws(() => resolvePreset({ cutting: 3 }), /preset.cutting/);
  assert.throws(() => resolvePreset({ cutting: "engine", role: "boss" }), /preset.role/);
});

// covers: REQ-OHI-BROWSER-002
test("the presets' cut policies are ones shruti-browser accepts", async (t) => {
  const check = await cutChecker();
  if (!check) return t.skip("shruti-browser is not installed and SHRUTI_REPO is not set");
  for (const [name, preset] of Object.entries(PRESETS))
    assert.deepEqual(check(preset.cutting), [], name);
});

// covers: REQ-OHI-BROWSER-007
test("hub sets every bridge setting for the hub's release in one place", () => {
  assert.deepEqual(hubSettings(), { ...HUBS["1.1"] });
  assert.deepEqual(hubSettings("1.0"), {
    handOver: false,
    segmentMarks: false,
    discardRanges: false,
    reportLost: false,
    nadi: false,
  });
  assert.equal(hubSettings("1.1", { handOver: false }).handOver, false);
  assert.throws(
    () => hubSettings("1.0", { segmentMarks: true }),
    /segmentMarks: a hub of 1.0 refuses it/,
  );
  assert.throws(() => hubSettings("2.0"), /hub: "1.1" or "1.0"/);
  assert.throws(() => hubSettings("1.1", { handOver: "yes" }), /handOver: true or false/);
  const old = plan(baseOptions({ hub: "1.0" }));
  assert.equal(old.browser.handOver, false);
  assert.equal(old.browser.segmentMarks, false);
  assert.equal(old.browser.discardRanges, false);
  assert.equal(old.browser.journal.reportLost, false);
  assert.deepEqual(old.browser.nadi, { traceparent: false, stats: false });
  const current = plan(baseOptions());
  assert.equal(current.hub, "1.1");
  assert.equal(current.browser.handOver, true);
  assert.equal(current.browser.segmentMarks, true);
  assert.equal(current.browser.discardRanges, true);
  assert.equal(current.browser.journal.reportLost, true);
  assert.throws(
    () => plan(baseOptions({ hub: "1.0", journal: { reportLost: true } })),
    /reportLost/,
  );
});

// covers: REQ-OHI-BROWSER-008
test("Nadi's switches are off unless asked, and refused for an older hub", () => {
  assert.deepEqual(nadiSettings(undefined), { traceparent: false, stats: false });
  assert.deepEqual(nadiSettings({ traceparent: true }), { traceparent: true, stats: false });
  assert.deepEqual(nadiSettings({ stats: true, traceparent: false }), {
    traceparent: false,
    stats: true,
  });
  assert.throws(() => nadiSettings({ stats: true }, "1.0"), /nadi: a hub of 1.0 refuses it/);
  assert.deepEqual(nadiSettings({ stats: false }, "1.0"), { traceparent: false, stats: false });
  assert.throws(() => nadiSettings({ stats: 1 }), /nadi.stats/);
  assert.throws(() => nadiSettings(null), /nadi/);
  assert.deepEqual(plan(baseOptions({ nadi: { traceparent: true, stats: true } })).browser.nadi, {
    traceparent: true,
    stats: true,
  });
});

// covers: REQ-OHI-BROWSER-001
test("the journal is the person's and drops nothing unconfirmed by default", () => {
  assert.equal(journalOptions(undefined), false);
  assert.equal(journalOptions({ id: "p" }, false), false);
  const key = async () => null;
  const journal = journalOptions({ id: "p", key }, { name: "app-journal" });
  assert.deepEqual(
    { ...journal, key: typeof journal.key },
    {
      owner: "p",
      bytesMax: null,
      ageMaxMs: null,
      reportLost: true,
      key: "function",
      name: "app-journal",
    },
  );
  assert.equal(journalOptions({ id: "p" }, { bytesMax: 10, ageMaxMs: 20 }).bytesMax, 10);
  assert.throws(() => journalOptions({ id: "" }), /person.id/);
  assert.throws(() => journalOptions({ id: "p", key: "k" }), /person.key/);
});

// covers: REQ-OHI-BROWSER-012
test("bad options are refused by name before anything starts", () => {
  assert.throws(() => plan(undefined), /options are required/);
  assert.throws(() => plan(baseOptions({ hubUrl: "" })), /hubUrl/);
  assert.throws(() => plan(baseOptions({ ticket: "t" })), /ticket/);
  assert.throws(() => plan(baseOptions({ dictationFor: null })), /dictationFor/);
  assert.throws(() => plan(baseOptions({ onJournal: 1 })), /onJournal/);
  assert.throws(() => plan(baseOptions({ terms: { lexicon: {} } })), /terms.lexicon/);
  assert.throws(() => plan(baseOptions({ preset: "lecture" })), /no preset/);
  const planned = plan(
    baseOptions({ preset: "hold-to-talk", transport: "sse", quota: { softRatio: 0.5 } }),
  );
  assert.equal(planned.browser.url, "https://speech.example.org");
  assert.equal(planned.browser.cutting, PRESETS["hold-to-talk"].cutting);
  assert.equal(planned.browser.transport, "sse");
  assert.deepEqual(planned.browser.quota, { softRatio: 0.5 });
  assert.equal("workerUrl" in planned.browser, false);
});

// covers: REQ-OHI-BROWSER-012
test("the entry gives createOhi, which refuses bad options before it opens anything", async () => {
  const entry = await import("../index.js");
  assert.equal(typeof entry.createOhi, "function");
  assert.equal(typeof entry.micReadiness, "function");
  await assert.rejects(entry.createOhi(baseOptions({ hub: "0.9" })), /hub: "1.1" or "1.0"/);
});
