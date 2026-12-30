import { test } from "node:test";
import assert from "node:assert/strict";
import { AdminError, Committer, StoreError, memoryStore } from "../index.js";

/**
 * A fake hub admin: events per dictation, an ack cursor, reports given once, and a pull that
 * gives every event after the acked seq. `loseAcks` drops acks as if they never arrived.
 */
function fakeHub(events = [], reports = []) {
  const acked = new Map();
  const hub = {
    acked,
    events,
    reports,
    loseAcks: false,
    duplicateReports: [],
    pulls: 0,
    async pull() {
      hub.pulls += 1;
      const given = hub.reports.splice(0);
      return [...given, ...hub.events.filter((c) => c.seq > (acked.get(c.dictationId) ?? 0))];
    },
    async ack(list) {
      if (hub.loseAcks) return;
      for (const { dictationId, seq } of list) {
        acked.set(dictationId, Math.max(acked.get(dictationId) ?? 0, seq));
      }
    },
    async duplicates(counts) {
      hub.duplicateReports.push(counts);
    },
  };
  return hub;
}

const phrase = (dictationId, seq, part, text = "a note") => ({
  dictationId,
  seq,
  tenant: "t1",
  onBehalfOf: "p1",
  traceparent: null,
  event: { seq, kind: "phrase", phrase: { part, start: part * 100, length: 100, text } },
});

/**
 * A database standing in for the host's: one transaction per batch writes the lines and the
 * last_event_seq together, or neither. `failOn(events)` makes a transaction fail.
 */
function database(failOn = () => false) {
  const lines = new Map();
  const lastSeqs = new Map();
  return {
    lines,
    lastSeqs,
    lastSeq: async (dictationId) => lastSeqs.get(dictationId) ?? 0,
    storeBatch: async (events, marker) => {
      if (failOn(events)) throw new Error("transaction rolled back");
      for (const e of events) {
        const key = `${e.dictationId}/${e.seq}`;
        if (lines.has(key)) throw new Error(`stored twice: ${key}`);
        lines.set(key, e);
      }
      lastSeqs.set(marker.dictationId, marker.seq);
    },
  };
}

// covers: REQ-OHI-HOST-008
test("each event is stored once, through a failed transaction and a lost ack", async () => {
  const hub = fakeHub([1, 2, 3, 4].map((seq) => phrase("d1", seq, seq - 1)));
  let fail = true;
  const db = database(() => fail);
  const committer = new Committer({ admin: hub, lastSeq: db.lastSeq, storeBatch: db.storeBatch });
  await assert.rejects(committer.round(), StoreError);
  assert.equal(db.lines.size, 0);
  assert.equal(hub.acked.get("d1"), undefined, "nothing acked before the transaction resolved");
  fail = false;
  hub.loseAcks = true;
  const second = await committer.round();
  assert.deepEqual([second.stored, second.skipped], [4, 0]);
  hub.loseAcks = false;
  const third = await committer.round();
  assert.deepEqual(
    [third.stored, third.skipped],
    [0, 4],
    "the lost ack's events come again, skipped",
  );
  assert.deepEqual([...db.lines.keys()], ["d1/1", "d1/2", "d1/3", "d1/4"]);
  assert.equal(hub.acked.get("d1"), 4);
});

// covers: REQ-OHI-HOST-009
test("storeBatch gets a dictation's new events at once, typed, with its marker", async () => {
  const hub = fakeHub([
    phrase("d2", 2, 1),
    phrase("d1", 1, 0),
    phrase("d2", 1, 0),
    phrase("d1", 2, 1),
  ]);
  const store = memoryStore({ d1: 1 });
  const batches = [];
  const committer = new Committer({
    admin: hub,
    lastSeq: store.lastSeq,
    storeBatch: async (events, marker) => {
      batches.push([marker, events.map((e) => [e.seq, e.view.ending, e.view.part])]);
      await store.storeBatch(events, marker);
    },
  });
  assert.equal((await committer.round()).stored, 3);
  assert.deepEqual(batches, [
    [
      { dictationId: "d2", seq: 2 },
      [
        [1, "phrase", 0],
        [2, "phrase", 1],
      ],
    ],
    [{ dictationId: "d1", seq: 2 }, [[2, "phrase", 1]]],
  ]);
  assert.deepEqual([hub.acked.get("d1"), hub.acked.get("d2")], [2, 2]);
  assert.equal(store.events[0].event.kind, "phrase", "the raw event is there as the hub sent it");
  assert.throws(() => new Committer({ admin: hub, lastSeq: store.lastSeq }), /storeBatch/);
  assert.throws(() => new Committer({ admin: hub, storeBatch: store.storeBatch }), /lastSeq/);
  assert.throws(() => new Committer({ storeBatch() {}, lastSeq() {} }), /admin/);
});

// covers: REQ-OHI-HOST-008
test("a failing dictation holds only itself up; the others store and ack", async () => {
  const hub = fakeHub([phrase("bad", 1, 0), phrase("good", 1, 0), phrase("good", 2, 1)]);
  const db = database((events) => events[0].dictationId === "bad");
  const committer = new Committer({ admin: hub, lastSeq: db.lastSeq, storeBatch: db.storeBatch });
  const error = await committer.round().catch((e) => e);
  assert.ok(error instanceof StoreError);
  assert.deepEqual(
    error.failures.map((f) => f.dictationId),
    ["bad"],
  );
  assert.deepEqual([hub.acked.get("good"), hub.acked.get("bad")], [2, undefined]);
});

// covers: REQ-OHI-HOST-010
test("a crash after the transaction and before the ack resumes with no double store", async () => {
  const hub = fakeHub([1, 2, 3].map((seq) => phrase("d1", seq, seq - 1)));
  const db = database(); // survives the crash, as the host's database does
  hub.loseAcks = true; // the process died before its ack reached the hub
  await new Committer({ admin: hub, lastSeq: db.lastSeq, storeBatch: db.storeBatch }).round();
  hub.loseAcks = false;
  hub.events.push(phrase("d1", 4, 3), phrase("d1", 5, 4));
  const resumed = await new Committer({
    admin: hub,
    lastSeq: db.lastSeq,
    storeBatch: db.storeBatch,
  }).round();
  assert.deepEqual([resumed.stored, resumed.skipped], [2, 3]);
  assert.deepEqual([...db.lines.keys()], ["d1/1", "d1/2", "d1/3", "d1/4", "d1/5"]);
  assert.equal(hub.acked.get("d1"), 5);
});

// covers: REQ-OHI-HOST-012
test("reports are handed on once, kept when the handler fails; odd items never crash", async () => {
  const reports = [
    { kind: "lost", dictationId: "d9", fromSeq: 3, toSeq: 7, phrases: 2, words: 9 },
    { kind: "soundNotForwarded", dictationId: "d1", part: 4, why: "holdExpired" },
    { kind: "lostOnDevice", dictationId: "d1", part: 3, last: 5, why: "keyLost", bytes: 48200 },
    { kind: "somethingNew", detail: 1 },
  ];
  const hub = fakeHub(
    [{ dictationId: "d1", seq: 1, event: { seq: 1, kind: "brandNewKind", whatever: [1] } }],
    [...reports, { seq: "x" }, null],
  );
  const handed = [];
  let failing = true;
  const committer = new Committer({
    admin: hub,
    lastSeq: async () => 0,
    storeBatch: async (events) =>
      handed.push(["stored", events[0].view.kind, events[0].view.known]),
    report: async (item) => {
      if (item.kind === "lostOnDevice" && failing) throw new Error("mail down");
      handed.push([item.kind]);
    },
  });
  const first = await committer.round();
  assert.equal(first.reports, 5);
  assert.deepEqual(handed, [
    ["lost"],
    ["soundNotForwarded"],
    ["somethingNew"],
    ["ohi.malformed"],
    ["ohi.malformed"],
    ["stored", "brandNewKind", false],
  ]);
  failing = false;
  const second = await committer.round();
  assert.equal(second.reports, 1);
  assert.deepEqual(handed.at(-1), ["lostOnDevice"], "kept and handed on the next round");
});

// covers: REQ-OHI-HOST-012
test("a seq past the marker is stored but reported as a gap", async () => {
  const hub = fakeHub([phrase("d1", 5, 4)]);
  const seen = [];
  const store = memoryStore({ d1: 2 });
  const committer = new Committer({ admin: hub, ...store, report: (r) => seen.push(r) });
  await committer.round();
  assert.deepEqual(seen, [{ kind: "ohi.seqGap", dictationId: "d1", after: 2, next: 5 }]);
});

// covers: REQ-OHI-HOST-015
test("duplicates refused are reported to the hub, and kept when the report fails", async () => {
  const hub = fakeHub([phrase("d1", 1, 0), phrase("d1", 2, 1)]);
  let reportFails = true;
  const duplicates = hub.duplicates;
  hub.duplicates = async (counts) => {
    if (reportFails) throw new AdminError(503, null);
    return duplicates(counts);
  };
  const errors = [];
  const store = memoryStore({ d1: 1 });
  const committer = new Committer({
    admin: hub,
    lastSeq: store.lastSeq,
    onError: (e) => errors.push(e.status),
    storeBatch: async (events, marker) => (
      await store.storeBatch(events, marker),
      { duplicates: 1 }
    ),
  });
  await committer.round();
  assert.deepEqual(errors, [503]);
  reportFails = false;
  committer.countDuplicates({ passed: 1 });
  await committer.round();
  assert.deepEqual(hub.duplicateReports, [{ refused: 2, passed: 1 }]);
  await committer.round();
  assert.equal(hub.duplicateReports.length, 1, "nothing new: no report");
});

// covers: REQ-OHI-HOST-011
test("run backs off, waits retryAfterMs while the hub drains, stops at once", async () => {
  const store = memoryStore();
  const committer = new Committer({
    admin: { pull: async () => [], ack: async () => {} },
    ...store,
    firstPauseMs: 100,
    maxPauseMs: 1000,
  });
  const pauses = [1, 2, 3, 4, 5, 9].map((n) => committer.pauseAfter(new Error("x"), n));
  assert.ok(pauses[0] >= 50 && pauses[0] <= 100, `first ${pauses[0]}`);
  assert.ok(pauses[3] >= 400 && pauses[3] <= 800, `fourth ${pauses[3]}`);
  assert.ok(pauses[5] <= 1000, "capped");
  const draining = new AdminError(503, { problem: "draining", retryAfterMs: 1234 });
  assert.equal(committer.pauseAfter(draining, 7), 1234);

  let pulls = 0;
  const waiting = new Committer({
    ...store,
    firstPauseMs: 10,
    maxPauseMs: 20,
    admin: {
      ack: async () => {},
      pull: ({ signal }) => {
        pulls += 1;
        if (pulls < 3) return Promise.reject(new AdminError(0, null));
        return new Promise((resolve, reject) => {
          signal.addEventListener("abort", () => reject(new AdminError(0, null)));
        });
      },
    },
  });
  const errors = [];
  const running = waiting.run({ onError: (e) => errors.push(e.status) });
  while (pulls < 3) await new Promise((r) => setTimeout(r, 5));
  const started = Date.now();
  waiting.stop();
  await running;
  assert.ok(Date.now() - started < 500, "a long pull is let go at once");
  assert.deepEqual(errors, [0, 0], "the aborted pull at stop is not an error");
});

// covers: REQ-OHI-HOST-022
test("term proposals for stored phrases; a failing matcher never fails a round", async () => {
  const hub = fakeHub([
    phrase("d1", 1, 0, "the gearbx"),
    phrase("d1", 2, 1, "boom"),
    { dictationId: "d1", seq: 3, event: { seq: 3, kind: "paused" } },
  ]);
  const found = [];
  const errors = [];
  const committer = new Committer({
    admin: hub,
    ...memoryStore(),
    onError: (e) => errors.push(e.message),
    terms: {
      match: async (commit) => {
        if (commit.event.phrase?.text === "boom") throw new Error("lexicon broke");
        return commit.event.kind === "phrase" ? { seq: commit.seq, proposals: [1] } : null;
      },
    },
    onTerms: async (f) => found.push(f.seq),
  });
  assert.equal((await committer.round()).stored, 3);
  assert.deepEqual(found, [1]);
  assert.deepEqual(errors, ["lexicon broke"]);
});
