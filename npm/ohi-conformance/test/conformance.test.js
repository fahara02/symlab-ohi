import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { check } from "../index.js";
import { hooksHandler, soundSink } from "../../ohi-host/index.js";

test("the example binding built on ohi-host passes every check", async () => {
  const tickets = new Set();
  let n = 0;
  const hooks = hooksHandler({
    token: "hook-token",
    identify: async (ticket) => (tickets.delete(ticket) ? { principal: "u1", onBehalfOf: "p1", tenant: "t1" } : null),
    authorise: async () => ({ allow: false, reason: "noSuchDictation" }),
  });
  const kept = new Set();
  const sink = soundSink({ token: "hook-token", archive: async (part) => (kept.add(part.sha256), "kept") });
  const server = createServer((q, s) => (q.url === "/sound" ? sink : hooks)(q, s));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const results = await check({
      hooksUrl: `${base}/hooks`,
      soundUrl: `${base}/sound`,
      token: "hook-token",
      knownTicket: async () => {
        const ticket = `ticket-${n++}`;
        tickets.add(ticket);
        return ticket;
      },
    });
    for (const r of results) assert.ok(r.pass, `${r.name}: ${JSON.stringify(r.found)}`);
    assert.equal(results.length, 9);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
