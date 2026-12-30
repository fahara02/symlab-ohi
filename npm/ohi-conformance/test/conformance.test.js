import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { AdminClient, Committer, hooksHandler, memoryStore, soundSink } from "@fhr-den/ohi-host";
import { FakeHub, check, formatResults, phrases, runConformance } from "../index.js";
import { HOOK_TOKEN, startReference } from "./reference-binding.js";

const failedIds = (outcome) => outcome.results.filter((r) => !r.pass).map((r) => r.id);

// covers: REQ-OHI-HOST-030
test("a binding on ohi-host passes every check, from its URL with a probe", async () => {
  const binding = await startReference();
  try {
    const outcome = await runConformance({
      url: binding.url,
      token: HOOK_TOKEN,
      probe: binding.probe,
      openProfile: "notes",
    });
    assert.deepEqual(failedIds(outcome), [], formatResults(outcome));
    assert.equal(outcome.counts.skipped, 0, formatResults(outcome));
    const ids = outcome.results.map((r) => r.id);
    for (const id of [
      "H02",
      "H04",
      "H07",
      "H12",
      "S02",
      "S03",
      "S06",
      "S07",
      "C02",
      "C03",
      "C04",
    ]) {
      assert.ok(ids.includes(id), id);
    }
  } finally {
    await binding.close();
  }
});

// covers: REQ-OHI-HOST-031
test("each way of breaking the contract fails its own check", async () => {
  const cases = [
    [{ reusableTickets: true }, ["H04"]],
    [{ noToken: true }, ["H01-identify", "H01-authorise", "H01-vocabulary"]],
    [{ allowAll: true }, ["H08"]],
    [{ dropTrace: true }, ["H12"]],
    [{ answerBeforeKeep: true }, ["S06", "S07"]],
    [{ forgetLastSeq: true }, ["C02", "C03"]],
  ];
  for (const [faults, expected] of cases) {
    const binding = await startReference(faults);
    try {
      const outcome = await runConformance(
        { url: binding.url, token: HOOK_TOKEN, probe: binding.probe },
        { committerWaitMs: 3000 },
      );
      assert.equal(outcome.pass, false, JSON.stringify(faults));
      for (const id of expected) {
        assert.ok(
          failedIds(outcome).includes(id),
          `${JSON.stringify(faults)}: ${failedIds(outcome)}`,
        );
      }
    } finally {
      await binding.close();
    }
  }
});

// covers: REQ-OHI-HOST-032
test("in process: handlers and functions; what is not offered is skipped", async () => {
  const tickets = new Set();
  let n = 0;
  const kept = new Map();
  const hooks = hooksHandler({
    token: HOOK_TOKEN,
    identify: async ({ token }) => (tickets.delete(token) ? { principal: "desk-2" } : null),
    authorise: async () => ({ allow: false, reason: "noSuchDictation" }),
  });
  const sound = soundSink({
    token: HOOK_TOKEN,
    keep: async (meta) => (kept.set(`${meta.dictationId}/${meta.part}/${meta.sha256}`, meta), 204),
  });
  const store = memoryStore();
  let committer;
  let running;
  const outcome = await runConformance({
    hooks,
    sound,
    token: HOOK_TOKEN,
    ticket: async () => {
      const ticket = `ticket-${n++}`;
      tickets.add(ticket);
      return ticket;
    },
    kept: async ({ dictationId, part, sha256 }) => {
      const meta = kept.get(`${dictationId}/${part}/${sha256}`);
      return { kept: Boolean(meta), traceparent: meta?.traceparent ?? null };
    },
    stored: async (id) => store.events.filter((e) => e.dictationId === id),
    committer: {
      async start({ adminUrl, adminToken }) {
        const admin = new AdminClient({ url: adminUrl, token: adminToken });
        committer = new Committer({ admin, ...store, waitMs: 100, firstPauseMs: 20 });
        running = committer.run();
      },
      async stop() {
        committer.stop();
        await running;
      },
    },
  });
  assert.deepEqual(failedIds(outcome), [], formatResults(outcome));
  const skipped = outcome.results.filter((r) => r.skipped).map((r) => r.id);
  assert.deepEqual(skipped, ["H01-vocabulary", "H10", "H11", "H12"], "no open, no vocabulary");
  assert.match(formatResults(outcome), /passed, 0 failed, 4 skipped$/);
});

// covers: REQ-OHI-HOST-033
test("npx ohi-conformance <url> runs the kit from the command line", async () => {
  const binding = await startReference();
  const bin = fileURLToPath(new URL("../bin/ohi-conformance.js", import.meta.url));
  const run = (args, env = {}) =>
    new Promise((resolve) => {
      execFile(
        process.execPath,
        [bin, ...args],
        { env: { ...process.env, ...env }, timeout: 120_000 },
        (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }),
      );
    });
  try {
    const good = await run([binding.url, "--probe", binding.probe, "--open", "notes"], {
      OHI_HOOK_TOKEN: HOOK_TOKEN,
    });
    assert.equal(good.code, 0, good.stdout + good.stderr);
    assert.match(good.stdout, /0 failed, 0 skipped/);
    const json = await run([
      binding.url,
      "--probe",
      binding.probe,
      "--token",
      HOOK_TOKEN,
      "--json",
    ]);
    assert.equal(JSON.parse(json.stdout).pass, true);
    const wrong = await run([
      binding.url,
      "--probe",
      binding.probe,
      "--token",
      "not-the-token-0000",
    ]);
    assert.equal(wrong.code, 1);
    const usage = await run(["not-a-url"]);
    assert.equal(usage.code, 2);
    assert.match(usage.stderr, /usage: ohi-conformance/);
  } finally {
    await binding.close();
  }
});

// covers: REQ-OHI-HOST-034
test("the fake hub redelivers until acked, gives reports once, and checks its token", async () => {
  const hub = await new FakeHub().start();
  try {
    hub.load({ events: phrases("d1", 2), reports: [{ kind: "alert", budget: "P6" }] });
    hub.dropAcks = 1;
    const admin = new AdminClient({ url: hub.url, token: hub.token });
    let pulled = await admin.pull({ waitMs: 0 });
    assert.equal(pulled.length, 3);
    await admin.ack([{ dictationId: "d1", seq: 2 }]);
    pulled = await admin.pull({ waitMs: 0 });
    assert.deepEqual(
      pulled.map((c) => c.seq),
      [1, 2],
      "the dropped ack: given again",
    );
    await admin.ack([{ dictationId: "d1", seq: 2 }]);
    assert.equal(hub.allAcked(), true);
    await admin.duplicates({ refused: 2 });
    assert.deepEqual(hub.duplicates, { refused: 2, passed: 0 });
    const wrong = new AdminClient({ url: hub.url, token: "another-token-01234567" });
    assert.equal((await wrong.pull({ waitMs: 0 }).catch((e) => e)).status, 401);
  } finally {
    await hub.stop();
  }
});

// covers: REQ-OHI-HOST-030
test("the first slice's check() still answers its checks", async () => {
  const binding = await startReference();
  try {
    const results = await check({
      hooksUrl: `${binding.url}/hooks`,
      soundUrl: `${binding.url}/hooks/sound`,
      token: HOOK_TOKEN,
      knownTicket: async () => {
        const r = await fetch(binding.probe, {
          method: "POST",
          body: '{"op":"ticket"}',
          headers: { authorization: `Bearer ${HOOK_TOKEN}` },
        });
        return (await r.json()).ticket;
      },
    });
    assert.ok(results.length >= 15);
    for (const r of results) assert.ok(r.pass, `${r.name}: ${JSON.stringify(r.found)}`);
    assert.equal(createHash("sha256").update("").digest("hex").length, 64);
  } finally {
    await binding.close();
  }
});
