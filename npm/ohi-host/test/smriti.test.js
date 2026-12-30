import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SmritiError,
  checkLabels,
  smritiArchive,
  soundLabels,
  soundSink,
  uploadKey,
} from "../index.js";
import { HOOK_TOKEN, bearer, fakeWav, serve } from "./serve.js";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const SMRITI_TOKEN = "smriti-token-0123456789abcdef0123456789";
const TRACE = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";

/** A stand-in for Smriti's intake, as docs/control-api.md of Smriti writes it. */
function fakeSmriti() {
  const objects = new Map();
  const keys = new Map();
  const seen = [];
  let mode = "accept";
  const handler = async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const answer = (status, value) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
    };
    const error = (status, code, retryable = false) =>
      answer(status, { error: { code, message: code, next: "", retryable, details: {} } });
    seen.push({ path: request.url, headers: request.headers, bytes: body.length });
    if (request.headers.authorization !== `Bearer ${SMRITI_TOKEN}`)
      return error(401, "unauthorized");
    if (request.url !== "/v1/offer/upload") return error(404, "not_found");
    const key = request.headers["idempotency-key"];
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(key ?? "")) return error(400, "idempotency_key_missing");
    const digest = sha(body);
    if (request.headers["smriti-sha256"] && request.headers["smriti-sha256"] !== digest) {
      return error(422, "digest_mismatch");
    }
    if (mode === "paused") return error(409, "paused", true);
    if (mode === "full")
      return answer(200, { object: digest, outcome: "not_accepted", copies: [] });
    if (mode === "liar") return answer(200, { object: "0".repeat(64), outcome: "accepted" });
    const labels = JSON.parse(request.headers["smriti-labels"]);
    const outcome = objects.has(digest) ? "already_accepted" : "accepted";
    objects.set(digest, { labels, body });
    if (keys.has(key)) response.setHeader("idempotent-replay", "true");
    keys.set(key, outcome);
    return answer(200, { object: digest, outcome, copies: [], labels_kept: true, at_seq: 1 });
  };
  return { handler, objects, seen, setMode: (m) => (mode = m) };
}

const partOf = (wav, pcm, extra = {}) => ({
  dictationId: "d1",
  part: 4,
  partStart: 64000,
  sha256: sha(wav),
  soundSha256: sha(pcm),
  tenant: "t1",
  onBehalfOf: "p1",
  traceparent: TRACE,
  ...extra,
});

// covers: REQ-OHI-HOST-018
test("a part goes to Smriti's intake with labels and digest; kept only on receipt", async () => {
  const smriti = fakeSmriti();
  const daemon = await serve(smriti.handler);
  const archive = smritiArchive({
    url: daemon.url,
    token: SMRITI_TOKEN,
    labels: async (part) => ({ "office.room": `room-${part.part}` }),
  });
  const { wav, pcm } = fakeWav();
  try {
    assert.equal(await archive.keep(partOf(wav, pcm), wav), 204);
    const [request] = smriti.seen;
    assert.equal(request.headers["smriti-sha256"], sha(wav));
    assert.equal(request.headers["idempotency-key"], uploadKey(partOf(wav, pcm)));
    assert.match(
      request.headers.traceparent,
      /^00-4bf92f3577b34da6a3ce929d0e0e4736-[0-9a-f]{16}-01$/,
    );
    assert.notEqual(request.headers.traceparent, TRACE, "a child span of the hub's");
    assert.deepEqual(JSON.parse(request.headers["smriti-names"]), ["d1/4.wav"]);
    assert.deepEqual(smriti.objects.get(sha(wav)).labels, {
      "ohi.kind": "sound",
      "ohi.dictation": "d1",
      "ohi.part": "4",
      "ohi.part-start": "64000",
      "ohi.sound-sha256": sha(pcm),
      "ohi.tenant": "t1",
      "ohi.person": "p1",
      "ohi.trace": TRACE,
      "office.room": "room-4",
    });
    assert.equal(await archive.keep(partOf(wav, pcm), wav), 204, "already_accepted is a receipt");
    for (const [mode, code] of [
      ["paused", "paused"],
      ["full", "not_accepted"],
      ["liar", "wrong_object"],
    ]) {
      smriti.setMode(mode);
      const error = await archive.keep(partOf(wav, pcm), wav).catch((e) => e);
      assert.ok(error instanceof SmritiError, mode);
      assert.equal(error.code, code);
    }
    smriti.setMode("accept");
    const wrong = await archive
      .keep(partOf(wav, pcm, { sha256: "a".repeat(64) }), wav)
      .catch((e) => e);
    assert.deepEqual(
      [wrong.status, wrong.code],
      [422, "digest_mismatch"],
      "Smriti checks the digest too",
    );
  } finally {
    await daemon.close();
  }
});

// covers: REQ-OHI-HOST-018
test("through the sink: 2xx only after Smriti's receipt; a refusal is 503", async () => {
  const smriti = fakeSmriti();
  const daemon = await serve(smriti.handler);
  const folder = await mkdtemp(join(tmpdir(), "ohi-smriti-"));
  const tokenFile = join(folder, "api.token");
  await writeFile(tokenFile, `${SMRITI_TOKEN}\n`);
  const sink = await serve(
    soundSink({
      token: HOOK_TOKEN,
      keep: smritiArchive({
        url: daemon.url,
        tokenFile,
        gone: async (p) => p.onBehalfOf === "gone",
      }),
    }),
  );
  const { wav, pcm } = fakeWav([5, 6, 7]);
  const send = (person = "p1") =>
    fetch(sink.url, {
      method: "POST",
      body: wav,
      headers: {
        ...bearer(HOOK_TOKEN),
        "shruti-dictation": "d7",
        "shruti-part": "0",
        "shruti-sha256": sha(wav),
        "shruti-sound-sha256": sha(pcm),
        "shruti-onbehalfof": person,
      },
    });
  try {
    smriti.setMode("full");
    assert.equal((await send()).status, 503);
    assert.equal(smriti.objects.size, 0);
    smriti.setMode("accept");
    assert.equal((await send()).status, 204);
    assert.ok(smriti.objects.has(sha(wav)), "kept before the 2xx");
    assert.equal((await send("gone")).status, 410);
    assert.equal(smriti.seen.length, 2, "a part not wanted is never uploaded");
  } finally {
    await sink.close();
    await daemon.close();
    await rm(folder, { recursive: true, force: true });
  }
});

// covers: REQ-OHI-HOST-018
test("labels follow Smriti's rules; options are checked", () => {
  const labels = soundLabels({ dictationId: "d", part: 0, partStart: null, soundSha256: null });
  assert.deepEqual(labels, { "ohi.kind": "sound", "ohi.dictation": "d", "ohi.part": "0" });
  assert.throws(() => checkLabels({ "Bad.Key": "x" }), /label key/);
  assert.throws(() => checkLabels({ ok: "" }), /1 to 256/);
  assert.throws(() => checkLabels({ ok: "a\nb" }), /control/);
  assert.throws(
    () => checkLabels(Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`k${i}`, "v"]))),
    /32/,
  );
  assert.throws(() => smritiArchive({ token: SMRITI_TOKEN }), /url or socketPath/);
  assert.throws(() => smritiArchive({ url: "http://127.0.0.1:1" }), /token/);
  const key = uploadKey({ dictationId: "d", part: 1, sha256: "a".repeat(64) });
  assert.match(key, /^ohi:[0-9a-f]{64}$/);
});

// covers: REQ-OHI-HOST-018
test(
  "a unix socket daemon is reached by its socket path",
  { skip: process.platform === "win32" },
  async () => {
    const { createServer } = await import("node:http");
    const smriti = fakeSmriti();
    const folder = await mkdtemp(join(tmpdir(), "ohi-sock-"));
    const socketPath = join(folder, "api.sock");
    const server = createServer(smriti.handler);
    await new Promise((resolve) => server.listen(socketPath, resolve));
    try {
      const { wav, pcm } = fakeWav();
      const archive = smritiArchive({ socketPath, token: SMRITI_TOKEN });
      assert.equal(await archive.keep(partOf(wav, pcm), wav), 204);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      await rm(folder, { recursive: true, force: true });
    }
  },
);
