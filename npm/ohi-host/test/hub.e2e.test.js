// End to end against the real hub (SHRUTI_SERVER): a binding built on ohi-host serves the
// hooks and the sound sink and runs the committer; a client attaches over HTTP sessions with a
// ticket and a traceparent, sends a part and discards another. Run on a build machine:
//   SHRUTI_SERVER=/path/to/shruti-server node --test test/hub.e2e.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer as createHttp } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AdminClient,
  Committer,
  fileArchive,
  hooksHandler,
  memoryStore,
  nadiReports,
  soundSink,
} from "../index.js";

const SERVER = process.env.SHRUTI_SERVER;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

async function until(ready, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await ready();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`timed out waiting for ${what}`);
}

const config = ({ hub, metrics, admin, binding, dir }) => `
[server]
listen = [{ address = "127.0.0.1:${hub}" }]
metrics_address = "127.0.0.1:${metrics}"
shutdown_seconds = 1
drain_grace_seconds = 1

[authorise]
mode = "http"
identify_url = "http://127.0.0.1:${binding}/hooks/identify"
authorise_url = "http://127.0.0.1:${binding}/hooks/authorise"
vocabulary_url = "http://127.0.0.1:${binding}/hooks/vocabulary"
hook_token_env = "OHI_HOOK_TOKEN"
cache_seconds = 0
timeout_ms = 2000

[admin]
listen = "127.0.0.1:${admin}"
allowed_from = ["127.0.0.1"]
token_env = "OHI_ADMIN_TOKEN"
sound_spool = "${join(dir, "spool").replaceAll("\\", "/")}"

[recognisers.stand-in]
kind = "scripted"
texts = ["the gearbx is in the meeting room"]

[profiles.notes]
forward_sound = { url = "http://127.0.0.1:${binding}/hooks/sound", token_env = "OHI_HOOK_TOKEN" }

[profiles.notes.settings]
language = "en"
languages = [{ code = "en", scripts = ["latin"] }]
recognisers = [{ name = "stand-in" }]
layout = { fields = [{ id = "notes" }] }
keepsSound = true
liveWords = false
placement = false
`;

// covers: REQ-OHI-HOST-040
test(
  "over the real hub: hooks, a committed phrase stored once, its sound kept, the trace through",
  { skip: SERVER ? false : "SHRUTI_SERVER is not set" },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "ohi-e2e-"));
    const ports = { hub: await freePort(), metrics: await freePort(), admin: await freePort() };
    const hookToken = randomBytes(16).toString("hex");
    const adminToken = randomBytes(16).toString("hex");
    // Over HTTP sessions every request is identified again, so the test's ticket lasts the test.
    const tickets = new Set();
    const traces = [];
    const alerts = [];
    const archive = fileArchive({ folder: join(dir, "sound") });
    const hooks = hooksHandler({
      token: hookToken,
      identify: async ({ token }) =>
        tickets.has(token)
          ? { principal: "desk-1", onBehalfOf: "person-1", tenant: "office-1" }
          : null,
      authorise: async ({ onBehalfOf, target }) =>
        onBehalfOf === "person-1" && (target.kind === "dictation" || target.profile === "notes"),
      vocabulary: async ({ traceparent }) => (traces.push(traceparent), ["gearbox", "meeting"]),
    });
    const sink = soundSink({ token: hookToken, keep: archive });
    const server = createHttp((q, s) => (q.url.startsWith("/hooks/sound") ? sink : hooks)(q, s));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    ports.binding = server.address().port;
    const file = join(dir, "server.toml");
    await writeFile(file, config({ ...ports, dir }));
    let stderr = "";
    const hub = spawn(SERVER, ["--config", file], {
      stdio: ["ignore", "ignore", "pipe"],
      env: { ...process.env, OHI_HOOK_TOKEN: hookToken, OHI_ADMIN_TOKEN: adminToken },
    });
    hub.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(-6000)));
    const admin = new AdminClient({
      url: `http://127.0.0.1:${ports.admin}`,
      token: adminToken,
      healthUrl: `http://127.0.0.1:${ports.metrics}`,
    });
    const store = memoryStore();
    const committer = new Committer({
      admin,
      ...store,
      waitMs: 500,
      firstPauseMs: 100,
      report: nadiReports({ onAlert: (a) => alerts.push(a) }),
    });
    let running = null;
    try {
      await until(
        async () => hub.exitCode === null && (await admin.readyz().catch(() => false)),
        30_000,
        `the hub to be ready: ${stderr}`,
      );
      running = committer.run();
      const dictationId = await admin.open(
        "meeting-1",
        { onBehalfOf: "person-1", tenant: "office-1" },
        "notes",
      );
      const listed = await admin.dictations({ onBehalfOf: "person-1" });
      assert.ok(listed.some((d) => d.dictationId === dictationId));

      const traceId = randomBytes(16).toString("hex");
      const ticket = randomUUID();
      tickets.add(ticket);
      const base = `http://127.0.0.1:${ports.hub}`;
      const opened = await fetch(`${base}/v1/sessions`, {
        method: "POST",
        headers: { authorization: `Bearer ${ticket}`, "content-type": "application/json" },
        body: JSON.stringify({
          kind: "attach",
          dictationId,
          role: "speaker",
          traceparent: `00-${traceId}-${randomBytes(8).toString("hex")}-01`,
        }),
      });
      assert.equal(opened.status, 201, await opened.clone().text());
      const { session } = await opened.json();
      const send = async (ask, command) => {
        const r = await fetch(`${base}/v1/sessions/${session}/commands`, {
          method: "POST",
          headers: { authorization: `Bearer ${ticket}` },
          body: JSON.stringify({ kind: "command", ask, command }),
        });
        return [r.status, await r.json()];
      };
      const pcm = Buffer.alloc(16000 * 2);
      for (let i = 0; i < 16000; i++) pcm.writeInt16LE(Math.round(6000 * Math.sin(i / 7)), i * 2);
      let answer = await send(1, {
        kind: "sound",
        part: 0,
        partStart: 0,
        offset: 0,
        pcm16le: pcm.toString("base64"),
      });
      assert.equal(answer[0], 200, JSON.stringify(answer));
      answer = await send(2, { kind: "cut", part: 0, partStart: 0, length: 16000 });
      assert.equal(answer[0], 200, JSON.stringify(answer));
      answer = await send(3, {
        kind: "discard",
        part: 1,
        partStart: 16000,
        length: 8000,
        why: "silent",
      });
      assert.equal(answer[0], 200, JSON.stringify(answer));

      const phrase = await until(
        () => store.events.find((e) => e.view.ending === "phrase"),
        30_000,
        `a stored phrase: ${stderr}`,
      );
      assert.equal(phrase.view.text, "the gearbx is in the meeting room");
      assert.equal(
        phrase.view.soundSha256,
        sha(pcm),
        "the phrase's sound identity is our samples'",
      );
      assert.equal(phrase.traceparent?.split("-")[1], traceId, "the commit carries the trace");
      const discarded = await until(
        () => store.events.find((e) => e.view.ending === "discarded"),
        15_000,
        "the discarded part",
      );
      assert.deepEqual(
        [discarded.view.start, discarded.view.length, discarded.view.why],
        [16000, 8000, "silent"],
      );
      const seqs = store.events.filter((e) => e.dictationId === dictationId).map((e) => e.seq);
      assert.deepEqual(
        seqs,
        [...new Set(seqs)].sort((a, b) => a - b),
        "each seq stored once, in order",
      );

      const record = await until(
        async () => {
          const folder = join(dir, "sound", dictationId);
          const names = await import("node:fs/promises")
            .then((fs) => fs.readdir(folder))
            .catch(() => []);
          const json = names.find((n) => n.startsWith("0-") && n.endsWith(".json"));
          return json ? JSON.parse(await readFile(join(folder, json), "utf8")) : null;
        },
        30_000,
        "the part's sound kept",
      );
      assert.equal(record.soundSha256, sha(pcm), "the sink checked and kept the samples' digest");
      assert.equal(record.tenant, "office-1");
      assert.equal(record.traceparent?.split("-")[1], traceId, "the sound post carries the trace");
      assert.ok(
        traces.some((t) => t?.split("-")[1] === traceId),
        "the vocabulary hook got the trace",
      );

      assert.equal(await admin.live(false), false);
      assert.equal(await admin.liveState(), false);
      await admin.duplicates({ refused: 0, passed: 0 });
      const metrics = await admin.metrics();
      assert.ok(metrics.samples.length > 0);
      assert.equal(await admin.healthz(), true);
      await admin.revoke({ dictationId, person: "person-1" }, "meetingOver");
      await admin.end(dictationId, "meetingOver");
      const refused = await admin
        .open(null, { onBehalfOf: "person-1" }, "no-such-profile")
        .catch((e) => e);
      assert.equal(refused.kind, "refused", `${refused.status} ${refused.problem}`);
      const drained = await admin.drain({ graceMs: 500 });
      assert.equal(drained.draining, true);
      const code = await new Promise((resolve) => hub.once("exit", resolve));
      assert.equal(code, 0, stderr);
      assert.deepEqual(
        alerts.filter((a) => a.budget === "P7"),
        [],
      );
    } finally {
      committer.stop();
      await running;
      if (hub.exitCode === null) hub.kill("SIGKILL");
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      await rm(dir, { recursive: true, force: true });
    }
  },
);
