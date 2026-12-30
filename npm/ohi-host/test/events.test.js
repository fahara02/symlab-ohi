import { test } from "node:test";
import assert from "node:assert/strict";
import {
  accountSamples,
  childTraceparent,
  classify,
  describe,
  nadiReports,
  parseTraceparent,
  phraseKey,
  readAlert,
  readDeviceStats,
} from "../index.js";

const commit = (seq, event) => ({ dictationId: "d1", seq, tenant: "t1", onBehalfOf: "p1", event });

// covers: REQ-OHI-HOST-013
test("every part ending is read typed, with the marks added since rc.5", () => {
  const segment = { after: "gap", why: "dropped", samples: 43 };
  const phrase = describe(
    commit(5, {
      seq: 5,
      kind: "phrase",
      phrase: {
        part: 2,
        start: 32000,
        length: 16000,
        text: "a note",
        fromUnvoiced: true,
        segment,
        soundSha256: "a".repeat(64),
        rehomedFrom: { dictationId: "d0", part: 6 },
        label: "spk-1",
        saidAtMs: 1798400000000,
      },
    }),
  );
  assert.deepEqual(
    [
      phrase.ending,
      phrase.part,
      phrase.start,
      phrase.length,
      phrase.fromUnvoiced,
      phrase.segment,
      phrase.label,
      phrase.saidAtMs,
      phrase.tenant,
    ],
    ["phrase", 2, 32000, 16000, true, segment, "spk-1", 1798400000000, "t1"],
  );
  assert.equal(phraseKey(phrase), "d0/6", "a re-homed phrase is kept by its origin");
  const silence = describe(
    commit(6, {
      seq: 6,
      kind: "notHeard",
      notHeard: { part: 3, start: 48000, length: 8000, reason: "unvoiced", gaps: [] },
    }),
  );
  assert.deepEqual(
    [silence.ending, silence.reason, silence.unvoiced, phraseKey(silence)],
    ["notHeard", "unvoiced", true, null],
  );
  const discarded = describe(
    commit(7, {
      seq: 7,
      kind: "discarded",
      part: 4,
      partStart: 56000,
      length: 4000,
      why: "silent",
      segment: { after: "micLost", why: "muted" },
    }),
  );
  assert.deepEqual(
    [discarded.ending, discarded.start, discarded.length, discarded.why, discarded.segment.after],
    ["discarded", 56000, 4000, "silent", "micLost"],
  );
  const bare = describe(commit(8, { seq: 8, kind: "discarded", part: 5 }));
  assert.deepEqual(
    [bare.start, bare.length, bare.why],
    [null, null, null],
    "an older client's discard",
  );
  const missing = describe(
    commit(9, { seq: 9, kind: "missing", missing: { part: 6, last: 7, from: 60000, to: null } }),
  );
  assert.deepEqual(
    [missing.ending, missing.part, missing.last, missing.from, missing.to],
    ["missing", 6, 7, 60000, null],
  );
  const own = describe(commit(10, { seq: 10, kind: "phrase", phrase: { part: 8, text: "x" } }));
  assert.equal(phraseKey(own), "d1/8");
  const future = describe(commit(11, { seq: 11, kind: "speakerTurns", turns: [] }));
  assert.deepEqual([future.kind, future.known, future.ending], ["speakerTurns", false, null]);
  assert.equal(describe(commit(12, { seq: 12, kind: "paused" })).known, true);
  assert.equal(describe({ dictationId: "d", seq: 1 }).kind, null, "no event: nothing thrown");
});

// covers: REQ-OHI-HOST-013
test("pulled items are sorted into events, reports and malformed ones", () => {
  assert.equal(classify(commit(1, { kind: "phrase" })), "event");
  assert.equal(classify({ kind: "deviceStats", stats: {} }), "report");
  assert.equal(classify({ kind: "anythingLater" }), "report");
  for (const odd of [
    null,
    3,
    {},
    { dictationId: "d", seq: 0, event: {} },
    { dictationId: "", seq: 1, event: {} },
    { dictationId: "d", seq: 1.5, event: {} },
    { dictationId: "d", seq: 1, event: null },
  ]) {
    assert.equal(classify(odd), "malformed", JSON.stringify(odd));
  }
});

// covers: REQ-OHI-HOST-014
test("sample accounting finds holes, gaps, overlaps and parts ended twice", () => {
  const views = [
    { ending: "phrase", part: 0, start: 0, length: 100 },
    { ending: "notHeard", part: 1, start: 100, length: 50 },
    { ending: "discarded", part: 2, start: 150, length: 50 },
    { ending: "missing", part: 3, last: 3, from: 150, to: 300 },
    { ending: "phrase", part: 4, start: 300, length: 10 },
  ];
  const whole = accountSamples(views);
  assert.deepEqual(
    [whole.parts, whole.problems],
    [5, []],
    "a discard inside a missing run is fine",
  );
  const broken = accountSamples([
    { ending: "phrase", part: 0, start: 0, length: 100 },
    { ending: "phrase", part: 1, start: 120, length: 10 },
    { ending: "phrase", part: 2, start: 125, length: 10 },
    { ending: "phrase", part: 4, start: 135, length: 10 },
    { ending: "notHeard", part: 4, start: 135, length: 10 },
    { ending: "missing", part: 5, last: 5, from: 145, to: null },
  ]);
  assert.deepEqual(
    broken.problems.map((p) => [p.kind, p.part]),
    [
      ["twice", 4],
      ["gap", 1],
      ["overlap", 2],
      ["partHole", 3],
    ],
  );
  assert.deepEqual(accountSamples([]), { parts: 0, samples: 0, problems: [] });
});

// covers: REQ-OHI-HOST-021
test("Nadi's deviceStats and alerts become typed callbacks; other reports go on", async () => {
  const trace = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
  const heard = [];
  const report = nadiReports({
    onDeviceStats: (stats) =>
      heard.push([
        "stats",
        stats.dictationId,
        stats.seq,
        stats.final,
        stats.stats.keptBytes,
        stats.traceparent,
      ]),
    onAlert: (alert) => heard.push(["alert", alert.budget, alert.meaning, alert.value, alert.site]),
    onOther: (item) => heard.push(["other", item.kind]),
  });
  await report({
    kind: "deviceStats",
    dictationId: "d1",
    tenant: "t1",
    onBehalfOf: "p1",
    traceparent: trace,
    stats: { seq: 3, final: true, keptBytes: 64000 },
  });
  await report({
    kind: "alert",
    budget: "P6",
    value: 1600,
    limit: 0,
    dictationId: "d1",
    part: 3,
    site: "north-1",
  });
  await report({ kind: "alert", budget: "P99", value: 1 });
  await report({ kind: "lostOnDevice", dictationId: "d1", part: 3, last: 5 });
  await report({ kind: "deviceStats", stats: null });
  assert.deepEqual(heard, [
    ["stats", "d1", 3, true, 64000, trace],
    ["alert", "P6", "samples lost", 1600, "north-1"],
    ["alert", "P99", null, 1, null],
    ["other", "lostOnDevice"],
    ["other", "deviceStats"],
  ]);
  assert.equal(readDeviceStats({ kind: "alert" }), null);
  assert.equal(readAlert({ kind: "alert" }), null);
  await nadiReports()({ kind: "alert", budget: "P7" }); // no callbacks: nothing thrown
});

// covers: REQ-OHI-HOST-021
test("a child span keeps the trace and its flags, and a bad parent gives none", () => {
  const parent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
  const child = parseTraceparent(childTraceparent(parent));
  assert.equal(child.traceId, "4bf92f3577b34da6a3ce929d0e0e4736");
  assert.equal(child.flags, "01");
  assert.notEqual(child.parentId, "00f067aa0ba902b7");
  assert.equal(childTraceparent("01-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"), null);
  assert.equal(childTraceparent(undefined), null);
  assert.equal(parseTraceparent("00-4BF92F3577B34DA6A3CE929D0E0E4736-00f067aa0ba902b7-01"), null);
  assert.equal(parseTraceparent(parent).sampled, true);
});
