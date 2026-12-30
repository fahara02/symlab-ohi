// The demo's host binding: examples/binding.js made whole for one machine. It serves the hooks,
// the sound sink (each part a WAV file on disk), the page and its modules, and two calls for the
// page (a ticket, a dictation for a target), and it stores every committed event once, in
// memory. Replace the in-memory parts with your own database and archive.

import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  hooksHandler,
  AdminClient,
  Committer,
  soundSink,
  wavBytes,
} from "../../npm/ohi-host/index.js";
import { serveStatic } from "./static.js";

/** The one person of the demo, and the page that acts for them. */
export const PERSON = "person-demo";
const PRINCIPAL = "demo-page";
const PROFILES = new Set(["dictation", "conversation", "hold"]);
const TICKET_MS = 60_000;

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16 * 1024) throw new Error("too large");
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

function reply(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, { "content-type": "application/json" });
  response.end(body);
}

/**
 * Starts the binding. `o`: { port, adminUrl, adminToken, hookToken, soundDir, log }. Resolves
 * with `{ url, ticket(), dictationFor(target), startCommitter(), commits, sounds, close() }`.
 */
export async function startBinding(o) {
  const log = o.log ?? (() => {});
  const tickets = new Map(); // ticket -> expiry; single use
  const admin = new AdminClient({ url: o.adminUrl, token: o.adminToken });
  const byNote = new Map(); // a target's note -> its dictation id
  const commits = [];
  const sounds = [];

  const ticket = async () => {
    const token = randomUUID();
    tickets.set(token, Date.now() + TICKET_MS);
    return { token, expiresInMs: TICKET_MS };
  };

  /** Opens the target's dictation, or finds the one it has; `replaces`: one that ended. */
  const dictationFor = async (asked) => {
    const target = asked?.target ?? asked ?? {};
    const profile = PROFILES.has(target.profile) ? target.profile : "dictation";
    const key = `${profile}:${target.note ?? "note"}`;
    const known = byNote.get(key);
    if (known && !asked?.replaces) {
      const open = await admin.dictations({ onBehalfOf: PERSON });
      if (open.some((d) => d.dictationId === known)) return known;
    }
    const dictationId = await admin.open(key.slice(0, 128), { onBehalfOf: PERSON }, profile);
    await admin.grant({ dictationId, person: PERSON, roles: ["speaker", "editor", "viewer"] });
    byNote.set(key, dictationId);
    log(`dictation ${dictationId} for ${key}`);
    return dictationId;
  };

  const hooks = hooksHandler({
    token: o.hookToken,
    identify: async ({ token }) => {
      const until = tickets.get(token);
      tickets.delete(token);
      return until && until > Date.now() ? { principal: PRINCIPAL, onBehalfOf: PERSON } : null;
    },
    authorise: async ({ onBehalfOf, target }) => {
      if (onBehalfOf !== PERSON) return { allow: false, reason: "unknownPerson" };
      if (target.kind === "open") return PROFILES.has(target.profile);
      return true; // a real binding looks the dictation up and checks consent here
    },
    vocabulary: async () => ["agenda", "minutes", "office"],
  });

  const sink = soundSink({
    token: o.hookToken,
    keep: async (part, wav) => {
      const folder = path.join(o.soundDir, part.dictationId);
      await mkdir(folder, { recursive: true });
      const file = path.join(folder, `${part.part}-${part.sha256.slice(0, 12)}.wav`);
      await writeFile(file, await wavBytes(wav)); // the same part again writes the same file
      sounds.push({ dictationId: part.dictationId, part: part.part, file });
      return 204;
    },
  });

  const lastSeqs = new Map(); // a real binding keeps these in its database, with the lines
  const committer = new Committer({
    admin,
    waitMs: 2_000,
    lastSeq: async (id) => lastSeqs.get(id) ?? 0,
    storeBatch: async (events, marker) => {
      // One transaction in a real database: the lines and the last_event_seq together.
      commits.push(...events);
      lastSeqs.set(marker.dictationId, marker.seq);
      for (const e of events) log(`stored ${e.dictationId} #${e.seq} ${e.view.kind}`);
    },
    report: async (entry) => log(`reported ${entry.kind} ${entry.dictationId ?? ""}`),
  });
  // Started once the hub listens (`startCommitter`), so its first pulls do not fail.
  let running = Promise.resolve();
  const startCommitter = () => {
    running = committer.run({ onError: (error) => log(`committer: ${error.message}`) });
  };

  const app = async (request, response) => {
    const where = request.url.split("?")[0];
    if (request.method === "POST" && where === "/app/ticket")
      return reply(response, 200, await ticket());
    if (request.method === "POST" && where === "/app/dictation") {
      const body = await readJson(request);
      return reply(response, 200, { dictationId: await dictationFor(body.target ?? body) });
    }
    if (request.method === "GET" && where === "/app/commits") {
      const id = new URL(request.url, "http://local").searchParams.get("dictationId");
      return reply(response, 200, { commits: commits.filter((c) => c.dictationId === id) });
    }
    return serveStatic(request, response);
  };

  const server = createServer((request, response) => {
    const where = request.url.split("?")[0];
    const handler = where === "/hooks/sound" ? sink : where.startsWith("/hooks/") ? hooks : app;
    Promise.resolve(handler(request, response)).catch((error) => {
      if (!response.headersSent) reply(response, 500, { problem: String(error.message) });
    });
  });
  await new Promise((resolve) => server.listen(o.port, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url,
    ticket,
    dictationFor,
    startCommitter,
    commits,
    sounds,
    async close() {
      committer.stop();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      await Promise.race([running, new Promise((resolve) => setTimeout(resolve, 3_000))]);
    },
  };
}
