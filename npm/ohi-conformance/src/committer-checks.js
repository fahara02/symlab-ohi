// The checks of the committer, against a stand-in for the hub's admin listener: every event
// stored once and in order, through redelivery (acks lost) and a crash before the ack, kinds and
// reports it does not know passed by, and the commits' traceparent kept.

import { randomBytes } from "node:crypto";
import { FakeHub } from "./fake-hub.js";
import { until } from "./http.js";

const trace = () => `00-${randomBytes(16).toString("hex")}-${randomBytes(8).toString("hex")}-01`;

/** `count` phrase events of a new dictation, seq from `from`, each with its trace. */
export function phrases(dictationId, count, from = 1) {
  const traceparent = trace();
  return Array.from({ length: count }, (_, i) => {
    const seq = from + i;
    return {
      dictationId,
      seq,
      tenant: null,
      onBehalfOf: null,
      traceparent,
      event: {
        seq,
        at: 1798400000000 + seq,
        kind: "phrase",
        phrase: { part: seq - 1, start: (seq - 1) * 16000, length: 16000, text: `line ${seq}` },
      },
    };
  });
}

const newId = (name) => `conf-${name}-${randomBytes(4).toString("hex")}`;

/** Every seq stored for a dictation, in the order stored. */
async function seqs(binding, dictationId) {
  return ((await binding.stored(dictationId)) ?? []).map((e) => e.seq);
}

const once = (list, count) => list.length === count && list.every((seq, i) => seq === i + 1);

/** Runs a scenario with a fresh fake hub; stops the committer and the hub after it. */
async function scenario(binding, work) {
  const hub = await new FakeHub().start();
  const run = { hub, started: false };
  const start = async () => {
    await binding.committer.start({ adminUrl: hub.url, adminToken: hub.token });
    run.started = true;
  };
  const stop = async () => {
    if (run.started) await binding.committer.stop();
    run.started = false;
  };
  try {
    return await work(hub, start, stop);
  } finally {
    await stop();
    await hub.stop();
  }
}

/** Runs the committer checks; needs `binding.committer` and `binding.stored`. */
export async function committerChecks(binding, { note, skip }, { waitMs = 15_000 } = {}) {
  const names = ["C01", "C02", "C03", "C04", "C05"];
  if (!binding.committer || !binding.stored) {
    for (const id of names) skip(id, "the committer checks", "no committer or stored reader given");
    return;
  }
  await scenario(binding, async (hub, start) => {
    const a = newId("a");
    const b = newId("b");
    hub.load({ events: [...phrases(a, 5), ...phrases(b, 3)] });
    await start();
    const acked = await until(() => hub.allAcked(), waitMs);
    const [sa, sb] = [await seqs(binding, a), await seqs(binding, b)];
    note(
      "C01",
      "every event is stored once, in seq order, and acked up to the last seq",
      acked && once(sa, 5) && once(sb, 3),
      { acked, stored: { [a]: sa, [b]: sb } },
    );
    const stored = (await binding.stored(a)) ?? [];
    const kept = stored.filter((e) => "traceparent" in e);
    if (kept.length === 0) skip("C05", "the commits' traceparent is kept", "the reader gives none");
    else {
      note(
        "C05",
        "the commits' traceparent is kept with the stored events",
        kept.every((e) => e.traceparent === hub.events[0].traceparent),
        kept[0]?.traceparent,
      );
    }
  });
  await scenario(binding, async (hub, start) => {
    const d = newId("redelivered");
    hub.dropAcks = 3;
    hub.load({ events: phrases(d, 4) });
    await start();
    const acked = await until(() => hub.allAcked(), waitMs);
    const stored = await seqs(binding, d);
    note(
      "C02",
      "events given again after lost acks are stored once",
      acked && once(stored, 4) && hub.acksSeen > 3,
      { acked, stored, acks: hub.acksSeen },
    );
  });
  await scenario(binding, async (hub, start, stop) => {
    const d = newId("crash");
    hub.dropAcks = Number.MAX_SAFE_INTEGER; // the process dies before any ack reaches the hub
    hub.load({ events: phrases(d, 3) });
    await start();
    const wrote = await until(async () => (await seqs(binding, d)).length >= 3, waitMs);
    await stop();
    hub.dropAcks = 0;
    hub.load({ events: phrases(d, 2, 4) });
    await start();
    const acked = await until(() => hub.allAcked(), waitMs);
    const stored = await seqs(binding, d);
    note(
      "C03",
      "a crash before the ack resumes with every event stored once, none lost",
      wrote && acked && once(stored, 5),
      { wrote, acked, stored },
    );
  });
  await scenario(binding, async (hub, start) => {
    const d = newId("odd");
    const events = phrases(d, 3);
    events[1] = { ...events[1], event: { seq: 2, kind: "conformanceNewKind", data: [1] } };
    hub.load({
      events,
      reports: [
        { kind: "conformanceNewReport", n: 1 },
        { kind: "alert", budget: "P6", value: 1, limit: 0 },
        { kind: "deviceStats", dictationId: d, stats: { seq: 1 } },
      ],
    });
    await start();
    const acked = await until(() => hub.allAcked(), waitMs);
    const stored = await seqs(binding, d);
    note(
      "C04",
      "kinds and reports it does not know are passed by; the events after them are stored",
      acked && once(stored, 3),
      { acked, stored },
    );
  });
}
