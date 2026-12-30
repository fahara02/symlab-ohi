import { test } from "node:test";
import assert from "node:assert/strict";
import { createOhiWith } from "../src/ohi.js";
import { sortMessage, proposeTerms } from "../src/events.js";
import { Notices } from "../src/notices.js";
import { MESSAGES } from "../src/messages.js";
import { baseOptions, fakeEngine } from "./fake-engine.js";

const speaking = (more = {}) => ({
  kind: "speaking",
  part: 0,
  offset: 0,
  heardAtMs: null,
  ...more,
});

async function setUp(more = {}) {
  const engine = fakeEngine();
  const ohi = await createOhiWith(engine, baseOptions(more));
  const dictation = await ohi.open({ note: "n1" });
  return { engine, ohi, dictation, handle: engine.handles[0] };
}

// covers: REQ-OHI-BROWSER-001, REQ-OHI-BROWSER-013
test("createOhi opens shruti-browser with the preset and the host's functions", async () => {
  const replaced = [];
  const engine = fakeEngine();
  const ohi = await createOhiWith(
    engine,
    baseOptions({
      preset: "conversation",
      replacementFor: async (old, target) => {
        replaced.push([old, target]);
        return "d-new";
      },
    }),
  );
  const options = engine.opened[0];
  assert.equal(options.url, "https://speech.example.org");
  assert.equal(options.cutting.voicedRule, "share");
  assert.equal(options.journal.owner, "person-1");
  assert.deepEqual(await options.getToken("d-1"), { token: "ticket-d-1", expiresInMs: 60_000 });
  const dictation = await ohi.open({ note: "n1" });
  assert.equal(dictation.dictationId, "d-n1");
  assert.equal(dictation.role, "speaker");
  assert.equal(engine.handles[0].role, "speaker");
  await ohi.open({ note: "n2" }, "viewer");
  await ohi.open({ note: "n3" }, { role: "editor" });
  assert.deepEqual(
    engine.handles.map((h) => h.role),
    ["speaker", "viewer", "editor"],
  );
  assert.equal(await options.onGone("d-n1"), "d-new");
  assert.deepEqual(replaced, [["d-n1", { note: "n1" }]]);
  assert.equal(ohi.preset.name, "conversation");
  assert.equal(ohi.hub, "1.1");
  await ohi.close();
  assert.equal(engine.closed, true);
});

// covers: REQ-OHI-BROWSER-013
test("a gone dictation is asked of dictationFor, with what it replaces", async () => {
  const asked = [];
  const engine = fakeEngine();
  await createOhiWith(
    engine,
    baseOptions({
      dictationFor: async (target) => {
        asked.push(target);
        return "d-2";
      },
    }),
  );
  assert.equal(await engine.opened[0].onGone("d-1"), "d-2");
  assert.deepEqual(asked, [{ replaces: "d-1", target: null }]);
});

// covers: REQ-OHI-BROWSER-012
test("open refuses an empty dictation id from the host", async () => {
  const engine = fakeEngine();
  const ohi = await createOhiWith(engine, baseOptions({ dictationFor: async () => "" }));
  await assert.rejects(ohi.open({}), /must resolve with a dictation id/);
});

// covers: REQ-OHI-BROWSER-004
test("the status follows the state, the hub's handover and drain, and readiness", async () => {
  const { dictation, handle } = await setUp();
  const seen = [];
  dictation.onStatus((status) => seen.push(status.key));
  assert.equal(dictation.describe().key, "connecting");
  handle.state(speaking());
  handle.message({ kind: "handingOver", waitMs: 1500 });
  assert.equal(dictation.describe().key, "handingOver");
  handle.state({ kind: "replaced" });
  assert.equal(dictation.describe().key, "replaced");
  handle.state({ kind: "connecting", attempt: 1 });
  handle.message({ kind: "goAway", retryAfterMs: 1000 });
  assert.equal(dictation.describe().key, "draining");
  handle.state({ kind: "editing" });
  assert.equal(dictation.describe().key, "editing");
  handle.message({ kind: "refusal", refusal: { kind: "draining", retryAfterMs: 500 } });
  handle.state({ kind: "connecting", attempt: 2 });
  assert.equal(dictation.describe().key, "draining");
  handle.state(speaking({ micLost: "deviceLost", processingForced: ["noiseSuppression"] }));
  const status = dictation.describe();
  assert.equal(status.key, "micLost");
  assert.deepEqual(
    status.notices.map((n) => n.key),
    ["processingForced"],
  );
  handle.message({
    kind: "readiness",
    readiness: { ready: false, missing: [{ first: 1, last: 1 }], notHeard: [], beingHeard: [3] },
  });
  assert.deepEqual(
    dictation.describe().notices.map((n) => n.key),
    ["processingForced", "missing", "beingHeard"],
  );
  assert.equal(dictation.readiness().missing, 1);
  assert.deepEqual(seen.slice(0, 4), ["speaking", "handingOver", "replaced", "connecting"]);
  await dictation.leave();
  assert.equal(handle.left, true);
});

// covers: REQ-OHI-BROWSER-004
test("a voice heard resets how long it has been quiet", async () => {
  const { dictation, handle } = await setUp();
  handle.state(speaking());
  assert.equal(dictation.describe().quietMs, undefined);
  handle.play("level", 0.4, true);
  assert.ok(dictation.describe().quietMs >= 0 && dictation.describe().quietMs < 1000);
  await dictation.leave();
});

// covers: REQ-OHI-BROWSER-005
test("device notices come from the journal, storage and drops, and clear", async () => {
  const { engine, ohi, dictation } = await setUp({
    onJournal: () => {
      throw new Error("the host's hook failing changes nothing");
    },
  });
  const options = engine.opened[0];
  const quota = {
    usageBytes: 8,
    quotaBytes: 10,
    softCapBytes: 7,
    hardCapBytes: 9,
    persisted: true,
  };
  options.onJournal({ kind: "quotaLow", was: "ok", ...quota });
  assert.deepEqual(
    ohi.notices().map((n) => n.key),
    ["quotaLow"],
  );
  options.onJournal({ kind: "quotaFull", was: "quotaLow", ...quota });
  assert.deepEqual(
    ohi.notices().map((n) => n.key),
    ["quotaFull"],
  );
  assert.deepEqual(
    dictation.describe().notices.map((n) => n.key),
    ["quotaFull"],
  );
  options.onJournal({ kind: "quotaOk", was: "quotaFull", ...quota });
  assert.deepEqual(ohi.notices(), []);
  options.onJournal({ kind: "keyLost", dictationId: "d-9", parts: 1, bytes: 10, why: "keyLost" });
  assert.match(ohi.notices()[0].text, /1 part kept on this device can no longer be opened/);
  ohi.dismiss("keyLost:d-9");
  options.onStorage({ risk: "notPersisted", persisted: false });
  options.onStorage({ risk: "low", persisted: true });
  assert.deepEqual(
    ohi.notices().map((n) => n.key),
    ["storageLow"],
  );
  options.onStorage({ risk: "none", persisted: true });
  options.onDropped({ dictationId: "d-1", reason: "purged", parts: 2, bytes: 9 });
  assert.deepEqual(ohi.notices(), []);
  options.onDropped({ dictationId: "d-1", reason: "age", parts: 2, bytes: 9 });
  options.onJournal({ kind: "ephemeralStorage", reason: "persistDeniedSmallQuota", ...quota });
  options.onJournal({ kind: "evicted", whole: false, dictations: [] });
  assert.deepEqual(
    ohi.notices().map((n) => n.key),
    ["dropped", "ephemeralStorage", "evicted"],
  );
  await ohi.close();
});

// covers: REQ-OHI-BROWSER-009
test("live words, phrases, discards, notHeard, missing and segment marks are events", async () => {
  const { dictation, handle } = await setUp();
  const got = [];
  for (const kind of [
    "LiveWords",
    "Phrase",
    "Discard",
    "NotHeard",
    "Missing",
    "Segment",
    "Readiness",
  ]) {
    dictation[`on${kind}`]((value) => got.push([kind, value]));
  }
  handle.message({ kind: "live", live: { part: 2, settled: "the meeting", moving: "starts" } });
  const segment = { after: "micLost", why: "muted" };
  handle.message({
    kind: "event",
    event: { seq: 4, kind: "phrase", phrase: { part: 3, text: "at ten", label: "a", segment } },
  });
  handle.message({
    kind: "event",
    event: { seq: 5, kind: "discarded", part: 4, partStart: 10, length: 20, why: "short" },
  });
  handle.message({
    kind: "event",
    event: {
      seq: 6,
      kind: "notHeard",
      notHeard: { part: 5, reason: "unvoiced", segment: { after: "gap", samples: 40 } },
    },
  });
  handle.message({
    kind: "event",
    event: { seq: 7, kind: "missing", missing: { part: 6, last: 6, from: 1, to: 2 } },
  });
  handle.message({ kind: "event", event: { seq: 8, kind: "placed", placement: {} } });
  handle.message({ kind: "readiness", readiness: { ready: true } });
  assert.deepEqual(
    got.map(([k]) => k),
    ["LiveWords", "Phrase", "Segment", "Discard", "NotHeard", "Segment", "Missing", "Readiness"],
  );
  assert.equal(got[0][1].text, "the meeting starts");
  assert.deepEqual(got[1][1], { seq: 4, part: 3, text: "at ten", label: "a", segment });
  assert.deepEqual(got[2][1], { part: 3, on: "phrase", after: "micLost", why: "muted" });
  assert.deepEqual(got[3][1], {
    seq: 5,
    part: 4,
    partStart: 10,
    length: 20,
    why: "short",
    segment: undefined,
  });
  assert.deepEqual(got[5][1], { part: 5, on: "notHeard", after: "gap", samples: 40 });
  assert.equal(got[7][1].ready, true);
  assert.equal(
    sortMessage({ kind: "note" }, () => {}),
    null,
  );
  await dictation.leave();
});

// covers: REQ-OHI-BROWSER-010
test("capture hints come apart from the other marks, which still pass through", async () => {
  const { dictation, handle } = await setUp();
  const hints = [];
  const marks = [];
  dictation.onCaptureHint((mark) => hints.push(mark.kind));
  dictation.onCaptureMark((mark) => marks.push(mark.type));
  handle.play("mark", { type: "hint", atSample: 10, kind: "clipping" });
  handle.play("mark", { type: "micLost", atSample: 20, segment: 1, why: "muted" });
  handle.play("mark", { type: "hint", atSample: 30, kind: "tooQuiet" });
  assert.deepEqual(hints, ["clipping", "tooQuiet"]);
  assert.deepEqual(marks, ["hint", "micLost", "hint"]);
  await dictation.leave();
});

// covers: REQ-OHI-BROWSER-011
test("Nighantu's proposals come for phrases when asked, and never break a phrase", async () => {
  const finds = [];
  const lexicon = {
    find(text, settings) {
      finds.push([text, settings]);
      if (text === "boom") throw new Error("too long");
      return text.includes("gearbx")
        ? [{ span: [4, 10], heard: "gearbx", termId: "part-gearbox", scorePermille: 758 }]
        : [];
    },
  };
  const { dictation, handle } = await setUp({
    terms: {
      lexicon: async (target) => (target.note ? lexicon : null),
      settings: { maxProposals: 3 },
    },
  });
  const proposals = [];
  const phrases = [];
  dictation.onPhrase((p) => phrases.push(p.text));
  dictation.onTermProposals((p) => proposals.push(p));
  for (const [seq, text] of [
    [1, "the gearbx is loud"],
    [2, "all fine"],
    [3, "boom"],
  ]) {
    handle.message({ kind: "event", event: { seq, kind: "phrase", phrase: { part: seq, text } } });
  }
  assert.deepEqual(phrases, ["the gearbx is loud", "all fine", "boom"]);
  assert.equal(proposals.length, 1);
  assert.deepEqual(
    proposals[0].proposals.map((p) => p.termId),
    ["part-gearbox"],
  );
  assert.deepEqual(finds[0][1], { maxProposals: 3 });
  assert.equal(proposeTerms(null, { text: "x" }), null);
  assert.equal(proposeTerms(lexicon, { text: "" }), null);
  await dictation.leave();
});

// covers: REQ-OHI-BROWSER-005
test("notices say nothing new when storage is fine again and nothing was shown", () => {
  const notices = new Notices(MESSAGES);
  let changes = 0;
  notices.onChange(() => changes++);
  notices.storage({ risk: "none" });
  assert.equal(changes, 0);
  notices.storage({ risk: "writeFailed", code: "quota" });
  notices.storage({ risk: "none" });
  assert.equal(changes, 2);
  notices.journal({ kind: "unknownKind" });
  assert.equal(changes, 2);
});
