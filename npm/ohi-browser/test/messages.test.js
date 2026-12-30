import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MESSAGES,
  describe,
  describeError,
  describeReadiness,
  fill,
  partsIn,
  processingNotice,
} from "../src/messages.js";

const STATES = [
  { kind: "connecting", attempt: 0 },
  { kind: "speaking", part: 0, offset: 0, heardAtMs: null },
  { kind: "paused", part: 1, offset: 10 },
  { kind: "editing" },
  { kind: "viewing" },
  { kind: "speakerElsewhere" },
  { kind: "micElsewhere", dictationId: "d" },
  { kind: "micFailed", code: "NotAllowedError" },
  { kind: "speakerGone", part: 1, offset: 2 },
  { kind: "replaced" },
  { kind: "quotaFull", part: 1, offset: 2 },
  { kind: "offline", keptParts: 3 },
  { kind: "ended", reason: "left" },
];

// covers: REQ-OHI-BROWSER-003
test("every tab state has a plain message, and a host may replace any text", () => {
  for (const state of STATES) {
    const said = describe(state);
    assert.ok(said.text.length > 0 && !said.text.includes("{"), state.kind);
    assert.equal(said.state, state);
    assert.ok(["ok", "info", "warn", "error"].includes(said.tone), state.kind);
  }
  assert.equal(
    describe({ kind: "offline", keptParts: 2 }, { offline: "Hors ligne" }).text,
    "Hors ligne",
  );
  assert.equal(describe({ kind: "mystery" }).text, "mystery");
});

// covers: REQ-OHI-BROWSER-004
test("a lost microphone, a handover, a drain and each way of ending have their own words", () => {
  const lost = describe({ kind: "speaking", part: 2, offset: 0, heardAtMs: 5, micLost: "muted" });
  assert.equal(lost.key, "micLost");
  assert.match(lost.text, /muted/);
  assert.equal(lost.tone, "warn");
  const speaking = { kind: "speaking", part: 2, offset: 0, heardAtMs: 5 };
  assert.equal(
    describe(speaking, MESSAGES, 0, { handingOver: { waitMs: 1500 } }).key,
    "handingOver",
  );
  assert.equal(describe({ kind: "replaced" }, MESSAGES, 0, { handingOver: {} }).key, "replaced");
  const draining = describe({ kind: "connecting", attempt: 1 }, MESSAGES, 0, {
    draining: { retryAfterMs: 900 },
  });
  assert.equal(draining.key, "draining");
  assert.equal(describe({ kind: "editing" }, MESSAGES, 0, { draining: {} }).key, "editing");
  const reasons = { revoked: "endedRevoked", gone: "endedGone", refused: "endedRefused" };
  Object.assign(reasons, {
    journalFailed: "endedJournalFailed",
    soundStopped: "endedSoundStopped",
    left: "ended",
  });
  for (const [reason, key] of Object.entries(reasons)) {
    assert.equal(describe({ kind: "ended", reason, detail: "consentWithdrawn" }).key, key, reason);
  }
  assert.equal(describe({ kind: "ended", reason: "revoked", detail: "x" }).params.detail, "x");
});

// covers: REQ-OHI-BROWSER-004
test("listening says how long it has been quiet, on the page's own clock", () => {
  const speaking = { kind: "speaking", part: 0, offset: 0, heardAtMs: 123456 };
  assert.equal(describe(speaking, MESSAGES, 4_000, { heardAt: 1_000 }).quietMs, 3_000);
  assert.equal(describe(speaking, MESSAGES, 4_000).quietMs, undefined);
  assert.equal(
    describe({ kind: "editing" }, MESSAGES, 4_000, { heardAt: 1_000 }).quietMs,
    undefined,
  );
});

// covers: REQ-OHI-BROWSER-004
test("voice processing the browser forced on is a notice naming it", () => {
  const state = { kind: "speaking", part: 0, offset: 0, heardAtMs: null };
  assert.equal(processingNotice(state), null);
  const forced = processingNotice({
    ...state,
    processingForced: ["echoCancellation", "autoGainControl"],
  });
  assert.equal(forced.key, "processingForced");
  assert.match(forced.text, /echo cancellation and automatic gain/);
  assert.equal(processingNotice({ kind: "paused", processingForced: ["noiseSuppression"] }), null);
});

// covers: REQ-OHI-BROWSER-006
test("readiness is counted in parts and said in words", () => {
  assert.equal(describeReadiness(null), null);
  const readiness = {
    ready: false,
    broken: false,
    questions: [],
    toConfirm: [],
    notPlaced: [],
    shownNotPlaced: [],
    instructions: [],
    notHeard: [4],
    missing: [
      { first: 2, last: 3 },
      { first: 9, last: 9 },
    ],
    beingHeard: [10, 11],
    awaited: { first: 12, last: 14 },
  };
  const said = describeReadiness(readiness);
  assert.deepEqual([said.missing, said.notHeard, said.beingHeard, said.awaited], [3, 1, 2, 3]);
  assert.deepEqual(
    said.notices.map((n) => n.text),
    [
      "3 parts never arrived",
      "1 part could not be heard",
      "2 parts being heard",
      "Waiting for 3 parts",
    ],
  );
  const ready = describeReadiness({
    ...readiness,
    ready: true,
    notHeard: [],
    missing: [],
    beingHeard: [],
    awaited: null,
  });
  assert.deepEqual(
    ready.notices.map((n) => n.key),
    ["ready"],
  );
  assert.equal(partsIn([]), 0);
});

// covers: REQ-OHI-BROWSER-003
test("texts are filled from their values, with plurals", () => {
  assert.equal(fill("{n} part{s}", { n: 1 }), "1 part");
  assert.equal(fill("{n} part{s}", { n: 0 }), "0 parts");
  assert.equal(fill("{parts} part{s} ({reason})", { parts: 2, reason: "age" }), "2 parts (age)");
  assert.equal(fill("{unknown}", {}), "{unknown}");
});

// covers: REQ-OHI-BROWSER-014
test("a refused call has plain words by its code", () => {
  const error = Object.assign(new Error("x"), { code: "unsentKept", detail: { parts: 2 } });
  assert.equal(describeError(error).key, "unsentKept");
  assert.equal(describeError({ code: "speakerElsewhere" }).key, "speakerElsewhere");
  assert.equal(describeError(new Error("boom")).key, "error");
  assert.equal(describeError({ code: "NO_LOCKS" }, { NO_LOCKS: "Nope" }).text, "Nope");
});
