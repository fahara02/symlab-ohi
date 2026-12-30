import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileArchive, soundSink } from "../index.js";
import { HOOK_TOKEN, bearer, fakeWav, serve } from "./serve.js";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const TRACE = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";

function sender(url, { wav, pcm }) {
  return (headers = {}, body = wav) =>
    fetch(url, {
      method: "POST",
      body,
      headers: Object.entries({
        ...bearer(HOOK_TOKEN),
        "content-type": "audio/wav",
        "shruti-dictation": "d1",
        "shruti-part": "4",
        "shruti-part-start": "64000",
        "shruti-sha256": sha(wav),
        "shruti-sound-sha256": sha(pcm),
        "shruti-tenant": "t1",
        "shruti-onbehalfof": "p1",
        traceparent: TRACE,
        ...headers,
      }).filter(([, value]) => value !== undefined),
    });
}

// covers: REQ-OHI-HOST-016
test("the sink answers 204 once kept, 410 when not wanted, 503 on failure", async () => {
  const kept = [];
  const errors = [];
  const sink = await serve(
    soundSink({
      token: HOOK_TOKEN,
      onError: (error) => errors.push(error.message),
      keep: async (meta, wav) => {
        if (meta.dictationId === "gone") return 410;
        if (meta.dictationId === "fail") throw new Error("store down");
        if (meta.dictationId === "odd") return 200;
        const chunks = [];
        for await (const chunk of wav) chunks.push(chunk);
        kept.push({ ...meta, wav: Buffer.concat(chunks) });
        return 204;
      },
    }),
  );
  const send = sender(sink.url, fakeWav());
  try {
    assert.equal((await send()).status, 204);
    const [part] = kept;
    assert.deepEqual(
      [part.dictationId, part.part, part.partStart, part.tenant, part.onBehalfOf],
      ["d1", 4, 64000, "t1", "p1"],
    );
    assert.equal(part.traceparent, TRACE, "the hub's trace reaches the archive");
    assert.equal(part.soundSha256, sha(fakeWav().pcm));
    assert.ok(part.wav.equals(fakeWav().wav), "the stream holds the checked bytes");
    assert.equal(part.bytes, fakeWav().wav.length);
    assert.equal((await send({ "shruti-dictation": "gone" })).status, 410);
    const failed = await send({ "shruti-dictation": "fail" });
    assert.deepEqual([failed.status, failed.headers.get("retry-after")], [503, "1"]);
    assert.equal((await send({ "shruti-dictation": "odd" })).status, 503);
    assert.equal(errors.length, 2);
    assert.equal((await send({ authorization: "Bearer wrong-token-000000" })).status, 401);
    assert.equal((await fetch(sink.url)).status, 405);
    assert.equal(kept.length, 1);
  } finally {
    await sink.close();
  }
});

// covers: REQ-OHI-HOST-016
test("both digests are checked, and malformed names are refused before the archive", async () => {
  let calls = 0;
  const sink = await serve(soundSink({ token: HOOK_TOKEN, keep: async () => (calls++, 204) }));
  const sound = fakeWav();
  const send = sender(sink.url, sound);
  try {
    const refused = async (headers, body, path) => {
      const r = await send(headers, body);
      assert.deepEqual([r.status, (await r.json()).path], [400, path], JSON.stringify(headers));
    };
    await refused({ "shruti-sha256": "0".repeat(64) }, undefined, "Shruti-Sha256");
    await refused({ "shruti-sound-sha256": "1".repeat(64) }, undefined, "Shruti-Sound-Sha256");
    const tiny = Buffer.from("RIFF");
    await refused({ "shruti-sha256": sha(tiny) }, tiny, "Shruti-Sound-Sha256");
    await refused({ "shruti-sha256": "nothex" }, undefined, "Shruti-Sha256");
    await refused({ "shruti-part": "-1" }, undefined, "Shruti-Part");
    await refused({ "shruti-part": "4294967296" }, undefined, "Shruti-Part");
    await refused({ "shruti-part-start": "1.5" }, undefined, "Shruti-Part-Start");
    await refused({ "shruti-dictation": "" }, undefined, "Shruti-Dictation");
    assert.equal(calls, 0);
    const upper = await send({ "shruti-sha256": sha(sound.wav).toUpperCase() });
    assert.equal(upper.status, 204, "hex in capitals is the same digest");
    const old = await send({ "shruti-sound-sha256": undefined });
    assert.equal(old.status, 204, "a hub that does not send the samples' digest");
  } finally {
    await sink.close();
  }
  const small = await serve(soundSink({ token: null, bytesMax: 10, keep: async () => 204 }));
  const r = await sender(small.url, sound)();
  assert.equal(r.status, 413);
  await small.close();
});

// covers: REQ-OHI-HOST-016
test("a part posted twice at once is kept once; a slow keep is 503", async () => {
  let calls = 0;
  let release;
  const sink = await serve(
    soundSink({
      token: HOOK_TOKEN,
      timeoutMs: 300,
      keep: async ({ dictationId, signal }) => {
        calls += 1;
        if (dictationId === "slow") {
          return new Promise((resolve) => signal.addEventListener("abort", () => resolve(204)));
        }
        await new Promise((resolve) => (release = resolve));
        return 204;
      },
    }),
  );
  const send = sender(sink.url, fakeWav());
  try {
    const first = send();
    while (!release) await new Promise((r) => setTimeout(r, 5));
    const again = send();
    await new Promise((r) => setTimeout(r, 50));
    release();
    assert.deepEqual([(await first).status, (await again).status], [204, 204]);
    assert.equal(calls, 1);
    const slow = await send({ "shruti-dictation": "slow" });
    assert.deepEqual([slow.status, (await slow.json()).problem], [503, "timeout"]);
  } finally {
    await sink.close();
  }
});

// covers: REQ-OHI-HOST-017
test("the file archive writes each part once, synced, before the sink says 204", async () => {
  const folder = await mkdtemp(join(tmpdir(), "ohi-sound-"));
  const archive = fileArchive({ folder, gone: async (part) => part.onBehalfOf === "withdrawn" });
  let keptAt2xx = null;
  const sink = await serve(soundSink({ token: HOOK_TOKEN, keep: archive }));
  const sound = fakeWav();
  const send = sender(sink.url, sound);
  const part = { dictationId: "d1", part: 4, sha256: sha(sound.wav) };
  try {
    assert.equal(await archive.has(part), false);
    const r = await send();
    keptAt2xx = await archive.has(part);
    assert.deepEqual([r.status, keptAt2xx], [204, true]);
    assert.equal((await send()).status, 204, "again: idempotent");
    const files = await readdir(join(folder, "d1"));
    assert.deepEqual(files.sort(), [`4-${part.sha256}.json`, `4-${part.sha256}.wav`]);
    const wav = await readFile(join(folder, "d1", `4-${part.sha256}.wav`));
    assert.ok(wav.equals(sound.wav));
    const record = JSON.parse(await readFile(join(folder, "d1", `4-${part.sha256}.json`), "utf8"));
    assert.deepEqual([record.partStart, record.tenant, record.traceparent], [64000, "t1", TRACE]);
    assert.equal(
      (await send({ "shruti-onbehalfof": "withdrawn", "shruti-dictation": "d2" })).status,
      410,
    );
    assert.equal((await send({ "shruti-dictation": "a/../b" })).status, 204);
    const names = await readdir(folder);
    assert.ok(
      names.some((n) => n.startsWith("h-")),
      "an odd id becomes a digest, never a path",
    );
    assert.ok(!names.includes("d2"));
  } finally {
    await sink.close();
    await rm(folder, { recursive: true, force: true });
  }
});
