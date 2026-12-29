// The host's sound sink for forward_sound: each heard part arrives as a WAV with its dictation,
// part, start, tenant and person; the binding archives it (by default in Smriti) and only then
// answers 2xx, so the hub releases the sound only once it is really kept.

import { createHash } from "node:crypto";

const BYTES_MAX = 64 * 1024 * 1024;

/**
 * A request handler for the sink.
 *
 * `archive({ wav, dictationId, part, partStart, sha256, tenant, onBehalfOf })` resolves with
 * "kept" (answers 204), "gone" (answers 410: the host does not want it, e.g. consent withdrawn)
 * or throws (answers 503, and the hub sends it again later). Sent twice, the same part has the
 * same sha256: archive must be idempotent by `(dictationId, part, sha256)`.
 */
export function soundSink({ archive, token }) {
  return async (request, response) => {
    if (request.method !== "POST") return end(response, 405);
    if (token !== undefined && request.headers.authorization !== `Bearer ${token}`) return end(response, 401);
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > BYTES_MAX) return end(response, 413);
      chunks.push(chunk);
    }
    const wav = Buffer.concat(chunks);
    const header = (name) => request.headers[name.toLowerCase()];
    const sha256 = String(header("Shruti-Sha256") ?? "");
    if (createHash("sha256").update(wav).digest("hex") !== sha256) return end(response, 400);
    const part = {
      wav,
      dictationId: String(header("Shruti-Dictation") ?? ""),
      part: Number(header("Shruti-Part")),
      partStart: header("Shruti-Part-Start") === undefined ? null : Number(header("Shruti-Part-Start")),
      sha256,
      tenant: header("Shruti-Tenant") ?? null,
      onBehalfOf: header("Shruti-OnBehalfOf") ?? null,
    };
    if (part.dictationId === "" || !Number.isSafeInteger(part.part)) return end(response, 400);
    try {
      const outcome = await archive(part);
      return end(response, outcome === "gone" ? 410 : 204);
    } catch {
      return end(response, 503);
    }
  };
}

function end(response, status) {
  response.writeHead(status);
  response.end();
}
