// A reference binding built on @fhr-den/ohi-host, with the conformance probe, for the kit's own
// tests. `faults` breaks it on purpose, one way at a time, to show each check can fail.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { AdminClient, Committer, hooksHandler, soundSink, wavBytes } from "@fhr-den/ohi-host";

export const HOOK_TOKEN = "hook-token-of-the-kit-0123";

export async function startReference(faults = {}) {
  const tickets = new Set();
  const traces = [];
  const kept = new Map(); // dictation/part/sha -> { traceparent }
  const lines = new Map(); // dictationId -> [{ seq, traceparent }]
  const lastSeqs = new Map();
  let committer = null;
  let running = null;

  const hooks = hooksHandler({
    token: faults.noToken ? null : HOOK_TOKEN,
    identify: async ({ token }) => {
      if (!tickets.has(token)) return null;
      if (!faults.reusableTickets) tickets.delete(token);
      return { principal: "desk-1", onBehalfOf: "person-1", tenant: "office-1" };
    },
    authorise: async ({ target }) => {
      if (faults.allowAll) return true;
      return target.kind === "open"
        ? target.profile === "notes"
        : { allow: false, reason: "noRight" };
    },
    vocabulary: async ({ traceparent }) => {
      if (traceparent && !faults.dropTrace) traces.push(traceparent);
      return ["agenda", "minutes"];
    },
  });

  const sink = soundSink({
    token: HOOK_TOKEN,
    keep: async (meta, wav) => {
      const key = `${meta.dictationId}/${meta.part}/${meta.sha256}`;
      const bytes = await wavBytes(wav);
      const keep = () => kept.set(key, { traceparent: meta.traceparent, bytes: bytes.length });
      if (faults.answerBeforeKeep) setTimeout(keep, 300);
      else keep();
      return 204;
    },
  });

  const startCommitter = ({ adminUrl, adminToken }) => {
    const admin = new AdminClient({ url: adminUrl, token: adminToken, timeoutMs: 3000 });
    committer = new Committer({
      admin,
      waitMs: 200,
      firstPauseMs: 50,
      maxPauseMs: 200,
      lastSeq: async (id) => (faults.forgetLastSeq ? 0 : (lastSeqs.get(id) ?? 0)),
      storeBatch: async (events, marker) => {
        const list = lines.get(marker.dictationId) ?? [];
        for (const e of events) list.push({ seq: e.seq, traceparent: e.traceparent });
        lines.set(marker.dictationId, list);
        lastSeqs.set(marker.dictationId, marker.seq);
      },
    });
    running = committer.run({ onError: () => {} });
  };

  const probe = async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw || "{}");
    const answer = (value) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
    };
    if (request.headers.authorization !== `Bearer ${HOOK_TOKEN}`)
      return response.writeHead(401).end();
    if (body.op === "ticket") {
      const ticket = randomUUID();
      tickets.add(ticket);
      return answer({ ticket });
    }
    if (body.op === "traces") return answer({ traceparents: traces });
    if (body.op === "kept") {
      const one = kept.get(`${body.dictationId}/${body.part}/${body.sha256}`);
      return answer({ kept: Boolean(one), traceparent: one?.traceparent ?? null });
    }
    if (body.op === "stored") return answer({ events: lines.get(body.dictationId) ?? [] });
    if (body.op === "committer" && body.action === "start")
      return (startCommitter(body), answer({}));
    if (body.op === "committer" && body.action === "stop") {
      committer?.stop();
      await running;
      return answer({});
    }
    response.writeHead(404).end();
  };

  const server = createServer((request, response) => {
    const where = request.url.split("?")[0];
    const handler = where === "/hooks/sound" ? sink : where === "/conformance" ? probe : hooks;
    handler(request, response);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url,
    probe: `${url}/conformance`,
    async close() {
      committer?.stop();
      await running;
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
