import { test } from "node:test";
import assert from "node:assert/strict";
import { AdminError, Committer, StoreError, memoryMarker } from "../index.js";

/**
 * A fake hub admin: events per dictation, an ack cursor, reports given once, and a pull that
 * gives every event after the acked seq. `loseAcks` drops acks as if they never arrived.
 */
function fakeHub(events = [], reports = []) {
  const acked = new Map();
  const hub = {
    acked, events, reports, loseAcks: false, duplicateReports: [], pulls: 0,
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
  dictationId, seq, tenant: "t1", onBehalfOf: "p1", traceparent: null,
  event: { seq, kind: "phrase", phrase: { part, start: part * 100, length: 100, text } },
});

// covers: REQ-OHI-HOST-008
test("each event is stored once, in order, through a failed store and a lost ack", async () => {
  const hub = fakeHub([1, 2, 3, 4].map((seq) => phrase("d1", seq, seq - 1)));
  const stored = [];
  let failOn = 3;
  const committer = new Committer({
    admin: hub,
    marker: memoryMarker(),
    store: async (commit, view) => {
      if (commit.seq === failOn) throw new Error("disk full");
      stored.push([commit.seq, view.ending]);
    },
  });
  await assert.rejects(committer.round(), StoreError);
  assert.deepEqual(stored, [[1, "phrase"], [2, "phrase"]]);
  assert.equal(hub.acked.get("d1"), 2, "only what was stored is acked");
  failOn = null;
  hub.loseAcks = true;
  const second = await committer.round();
  assert.deepEqual([second.stored, second.skipped], [2, 0]);
  hub.loseAcks = false;
  const third = await committer.round();
  assert.deepEqual([third.stored, third.skipped], [0, 2], "the lost ack's events come again, skipped");
  assert.deepEqual(stored.map(([seq]) => seq), [1, 2, 3, 4]);
  assert.equal(hub.acked.get("d1"), 4);
});

// covers: REQ-OHI-HOST-008
test("a failing dictation holds only itself up; the others store and ack", async () => {
  const hub = fakeHub([phrase("bad", 1, 0), phrase("good", 1, 0), phrase("good", 2, 1)]);
  const committer = new Committer({
    admin: hub, marker: memoryMarker(),
    store: async (commit) => {
      if (commit.dictationId === "bad") throw new Error("constraint");
    },
  });
  const error = await committer.round().catch((e) => e);
  assert.ok(error instanceof StoreError);
  assert.deepEqual(error.failures.map((f) => f.dictationId), ["bad"]);
  assert.deepEqual([hub.acked.get("good"), hub.acked.get("bad")], [2, undefined]);
});

// covers: REQ-OHI-HOST-009
test("storeBatch gets each dictation's new events at once, in order, and nothing twice", async () => {
  const hub = fakeHub([phrase("d2", 2, 1), phrase("d1", 1, 0), phrase("d2", 1, 0), phrase("d1", 2, 1)]);
  const marks = memoryMarker({ d1: 1 });
  const batches = [];
  const committer = new Committer({
    admin: hub,
    marker: { get: marks.get },
    storeBatch: async ({ dictationId, commits, views }) => {
      assert.equal(views.length, commits.length);
      batches.push([dictationId, commits.map((c) => c.seq)]);
      await marks.set(dictationId, commits.at(-1).seq); // the same transaction, in a real store
    },
  });
  assert.equal((await committer.round()).stored, 3);
  assert.deepEqual(batches, [["d2", [1, 2]], ["d1", [2]]]);
  assert.deepEqual([hub.acked.get("d1"), hub.acked.get("d2")], [2, 2]);
  assert.throws(() => new Committer({ admin: hub, marker: marks }), /exactly one/);
  assert.throws(() => new Committer({ admin: hub, store() {}, marker: { get() {} } }), /marker/);
});

// covers: REQ-OHI-HOST-010
test("a crash between store and ack resumes with no double store and nothing lost", async () => {
  const hub = fakeHub([1, 2, 3, 4, 5].map((seq) => phrase("d1", seq, seq - 1)));
  const durable = memoryMarker(); // stands for the binding's database
  const rows = new Map();
  const make = (crashAfter) => new Committer({
    admin: hub, marker: durable,
    store: async (commit) => {
      if (rows.has(commit.seq)) throw new Error(`stored twice: ${commit.seq}`);
      rows.set(commit.seq, commit);
      if (commit.seq === crashAfter) throw new Error("process killed");
    },
  });
  hub.loseAcks = true; // the crash came before any ack
  await assert.rejects(make(3).round());
  hub.loseAcks = false;
  // A new process: same database, new committer. Seq 3 was written but its marker was not.
  durable.marks.set("d1", 3);
  const resumed = await make(null).round();
  assert.deepEqual([resumed.stored, resumed.skipped], [2, 3]);
  assert.deepEqual([...rows.keys()], [1, 2, 3, 4, 5]);
  assert.equal(hub.acked.get("d1"), 5);
});

// covers: REQ-OHI-HOST-012
test("reports are handed on once, kept and tried again when the handler fails; odd items never crash", async () => {
  const reports = [
    { kind: "lost", dictationId: "d9", fromSeq: 3, toSeq: 7, phrases: 2, words: 9 },
    { kind: "soundNotForwarded", dictationId: "d1", part: 4, why: "holdExpired" },
    { kind: "lostOnDevice", dictationId: "d1", part: 3, last: 5, why: "keyLost", bytes: 48200 },
    { kind: "somethingNew", detail: 1 },
  ];
  const hub = fakeHub([
    { dictationId: "d1", seq: 1, event: { seq: 1, kind: "brandNewKind", whatever: [1] } },
  ], [...reports, { seq: "x" }, null]);
  const handed = [];
  let failing = true;
  const committer = new Committer({
    admin: hub, marker: memoryMarker(),
    store: async (commit, view) => handed.push(["stored", view.kind, view.known]),
    report: async (item) => {
      if (item.kind === "lostOnDevice" && failing) throw new Error("mail down");
      handed.push([item.kind]);
    },
  });
  const first = await committer.round();
  assert.equal(first.reports, 5);
  assert.deepEqual(handed, [["lost"], ["soundNotForwarded"], ["somethingNew"], ["ohi.malformed"],
    ["ohi.malformed"], ["stored", "brandNewKind", false]]);
  failing = false;
  const second = await committer.round();
  assert.equal(second.reports, 1);
  assert.deepEqual(handed.at(-1), ["lostOnDevice"], "kept and handed on the next round");
});

// covers: REQ-OHI-HOST-012
test("a seq past the marker is stored but reported as a gap", async () => {
  const hub = fakeHub([phrase("d1", 5, 4)]);
  const seen = [];
  const committer = new Committer({
    admin: hub, marker: memoryMarker({ d1: 2 }), store: async () => {}, report: (r) => seen.push(r),
  });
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
  const committer = new Committer({
    admin: hub, marker: memoryMarker({ d1: 1 }), onError: (e) => errors.push(e.status),
    store: async (commit) => (commit.seq === 2 ? "duplicate" : undefined),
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
test("run backs off after failures, waits retryAfterMs while the hub drains, and stops at once", async () => {
  const committer = new Committer({
    admin: { pull: async () => [], ack: async () => {} }, marker: memoryMarker(), store: async () => {},
    firstPauseMs: 100, maxPauseMs: 1000,
  });
  const pauses = [1, 2, 3, 4, 5, 9].map((n) => committer.pauseAfter(new Error("x"), n));
  assert.ok(pauses[0] >= 50 && pauses[0] <= 100, `first ${pauses[0]}`);
  assert.ok(pauses[3] >= 400 && pauses[3] <= 800, `fourth ${pauses[3]}`);
  assert.ok(pauses[5] <= 1000, "capped");
  const draining = new AdminError(503, { problem: "draining", retryAfterMs: 1234 });
  assert.equal(committer.pauseAfter(draining, 7), 1234);

  let pulls = 0;
  const waiting = new Committer({
    marker: memoryMarker(), store: async () => {}, firstPauseMs: 10, maxPauseMs: 20,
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
test("term proposals come for stored phrases; a failing matcher never fails the round", async () => {
  const hub = fakeHub([phrase("d1", 1, 0, "the gearbx"), phrase("d1", 2, 1, "boom"),
    { dictationId: "d1", seq: 3, event: { seq: 3, kind: "paused" } }]);
  const found = [];
  const errors = [];
  const committer = new Committer({
    admin: hub, marker: memoryMarker(), store: async () => {}, onError: (e) => errors.push(e.message),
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
