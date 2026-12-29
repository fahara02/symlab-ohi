import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { hooksHandler, targetOf, Committer, soundSink } from "../index.js";

async function serve(handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}
const post = (url, body, headers = {}) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

test("asks become typed targets; anything else is no target", () => {
  assert.deepEqual(targetOf({ kind: "open", profile: "notes", role: "speaker" }), { kind: "open", profile: "notes", role: "speaker" });
  assert.deepEqual(targetOf({ kind: "message", dictationId: "d1", role: "editor" }), { kind: "dictation", dictationId: "d1", role: "editor", message: true });
  assert.equal(targetOf({ kind: "open", profile: "notes", role: "boss" }), null);
});

test("the hooks answer as the contract says, and a binding that throws or a wrong token says no", async () => {
  const hooks = await serve(hooksHandler({
    token: "hook-token",
    identify: async (token) => (token === "ticket-1" ? { principal: "u1", onBehalfOf: "p1", tenant: "t1" } : null),
    authorise: async (caller, target) => {
      if (target.kind === "dictation" && target.dictationId === "boom") throw new Error("database down");
      return caller.tenant === "t1" ? true : { allow: false, reason: "consentWithdrawn" };
    },
  }));
  const auth = { authorization: "Bearer hook-token" };
  try {
    let r = await post(`${hooks.url}/hooks/identify`, { token: "ticket-1", peer: "1.2.3.4:5" }, auth);
    assert.deepEqual([r.status, await r.json()], [200, { principal: "u1", onBehalfOf: "p1", tenant: "t1" }]);
    r = await post(`${hooks.url}/hooks/identify`, { token: "other" }, auth);
    assert.equal(r.status, 401);
    r = await post(`${hooks.url}/hooks/authorise`, { principal: "u1", tenant: "t2", ask: { kind: "attach", dictationId: "d1", role: "speaker" } }, auth);
    assert.deepEqual(await r.json(), { allow: false, reason: "consentWithdrawn" });
    r = await post(`${hooks.url}/hooks/authorise`, { principal: "u1", tenant: "t1", ask: { kind: "attach", dictationId: "boom", role: "speaker" } }, auth);
    assert.deepEqual(await r.json(), { allow: false, reason: "hostError" });
    r = await post(`${hooks.url}/hooks/identify`, { token: "ticket-1" }, { authorization: "Bearer wrong" });
    assert.equal(r.status, 401);
  } finally {
    await hooks.close();
  }
});

/** A fake admin: commits per dictation, an ack cursor, a pull that gives what is not acked. */
function fakeAdmin(events) {
  const acked = new Map();
  return {
    acked,
    async pull() {
      return events.filter((c) => c.kind || c.seq > (acked.get(c.dictationId) ?? 0));
    },
    async ack(list) {
      for (const { dictationId, seq } of list) acked.set(dictationId, Math.max(acked.get(dictationId) ?? 0, seq));
    },
  };
}

test("the committer stores each event once, in order, even when a store fails halfway and an ack is lost", async () => {
  const events = [1, 2, 3, 4].map((seq) => ({ dictationId: "d1", seq, event: { seq } }));
  const admin = fakeAdmin(events);
  const stored = [];
  const markers = new Map();
  let failOn = 3;
  const committer = new Committer({
    admin,
    marker: { get: async (id) => markers.get(id) ?? 0, set: async (id, seq) => markers.set(id, seq) },
    store: async (c) => {
      if (c.seq === failOn) throw new Error("disk full");
      stored.push(c.seq);
    },
  });
  await assert.rejects(committer.round());
  assert.deepEqual(stored, [1, 2]);
  assert.equal(admin.acked.get("d1"), 2, "only what was stored is acked");
  failOn = null;
  admin.acked.set("d1", 0); // an ack that never reached the hub
  await committer.round();
  assert.deepEqual(stored, [1, 2, 3, 4], "nothing stored twice");
  assert.equal(admin.acked.get("d1"), 4);
});

test("the sound sink answers 2xx only once archived, checks the hash, and passes the names through", async () => {
  const kept = [];
  const sink = await serve(soundSink({
    archive: async (part) => {
      if (part.dictationId === "gone") return "gone";
      if (part.dictationId === "fail") throw new Error("store down");
      kept.push(part);
      return "kept";
    },
  }));
  const wav = Buffer.from("RIFF fake wav");
  const sha = createHash("sha256").update(wav).digest("hex");
  const send = (dictation, hash = sha) => fetch(sink.url, { method: "POST", body: wav, headers: {
    "shruti-dictation": dictation, "shruti-part": "4", "shruti-part-start": "64000", "shruti-sha256": hash,
    "shruti-tenant": "t1", "shruti-onbehalfof": "p1" } });
  try {
    assert.equal((await send("d1")).status, 204);
    assert.deepEqual([kept[0].part, kept[0].partStart, kept[0].tenant, kept[0].onBehalfOf], [4, 64000, "t1", "p1"]);
    assert.equal((await send("d1", "0".repeat(64))).status, 400, "a body that is not what was sent");
    assert.equal((await send("gone")).status, 410);
    assert.equal((await send("fail")).status, 503, "the hub sends it again later");
  } finally {
    await sink.close();
  }
});

test("storeBatch gets each dictation's new events at once, in order, and nothing twice", async () => {
  const events = [
    { dictationId: "d2", seq: 2 }, { dictationId: "d1", seq: 1 }, { dictationId: "d2", seq: 1 }, { dictationId: "d1", seq: 2 },
  ];
  const admin = fakeAdmin(events);
  const marks = new Map([["d1", 1]]);
  const batches = [];
  const committer = new Committer({
    admin,
    marker: { get: async (id) => marks.get(id) ?? 0 },
    storeBatch: async ({ dictationId, commits }) => {
      batches.push([dictationId, commits.map((c) => c.seq)]);
      marks.set(dictationId, commits.at(-1).seq);
    },
  });
  assert.equal(await committer.round(), 3);
  assert.deepEqual(batches, [["d2", [1, 2]], ["d1", [2]]]);
  assert.deepEqual([admin.acked.get("d1"), admin.acked.get("d2")], [2, 2]);
});
