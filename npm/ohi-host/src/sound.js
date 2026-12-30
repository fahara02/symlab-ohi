// The host's sound sink for `forward_sound`: each heard part arrives as a WAV with its
// dictation, part, start, tenant, person and the hub's traceparent. The sink checks both digests
// (the WAV body's and the samples'), hands the part to an archive adapter, and answers 2xx only
// once the adapter says the part is kept, so the hub lets the sound go only when it really is.

import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import {
  DeadlineError,
  SHA256_HEX,
  WireError,
  bearerMatches,
  isName,
  parseTraceparent,
  readBody,
  reply,
  tokensOf,
  withDeadline,
} from "./wire.js";

/** The largest part taken, in bytes (the hub's parts are far smaller). */
export const SOUND_BYTES_MAX = 64 * 1024 * 1024;
/** A WAV header's size: the samples' digest is of the bytes after it. */
export const WAV_HEADER_BYTES = 44;

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const PART_MAX = 4294967295;

/** The part's names from the hub's headers, checked before the body is read. */
function namesOf(headers) {
  const dictationId = headers["shruti-dictation"];
  if (!isName(dictationId)) throw new WireError(400, "expected a dictation id", "Shruti-Dictation");
  const part = Number(headers["shruti-part"]);
  if (!/^\d+$/.test(headers["shruti-part"] ?? "") || part > PART_MAX) {
    throw new WireError(400, "expected a part number", "Shruti-Part");
  }
  const startText = headers["shruti-part-start"];
  const partStart = startText === undefined ? null : Number(startText);
  if (startText !== undefined && (!/^\d+$/.test(startText) || !Number.isSafeInteger(partStart))) {
    throw new WireError(400, "expected samples from the start", "Shruti-Part-Start");
  }
  const digest = String(headers["shruti-sha256"] ?? "").toLowerCase();
  if (!SHA256_HEX.test(digest)) throw new WireError(400, "expected a SHA-256", "Shruti-Sha256");
  const soundText = headers["shruti-sound-sha256"];
  const soundSha256 = soundText === undefined ? null : String(soundText).toLowerCase();
  if (soundSha256 !== null && !SHA256_HEX.test(soundSha256)) {
    throw new WireError(400, "expected a SHA-256", "Shruti-Sound-Sha256");
  }
  const optional = (name) => (isName(headers[name]) ? headers[name] : null);
  return {
    dictationId,
    part,
    partStart,
    sha256: digest,
    soundSha256,
    tenant: optional("shruti-tenant"),
    onBehalfOf: optional("shruti-onbehalfof"),
    traceparent: parseTraceparent(headers.traceparent)?.value ?? null,
  };
}

/** Checks the body against both digests; throws a WireError naming the one that differs. */
export function checkDigests(wav, { sha256: whole, soundSha256 }) {
  if (sha256(wav) !== whole)
    throw new WireError(400, "the body is not what was sent", "Shruti-Sha256");
  if (soundSha256 === null) return;
  if (wav.length < WAV_HEADER_BYTES || sha256(wav.subarray(WAV_HEADER_BYTES)) !== soundSha256) {
    throw new WireError(400, "the samples are not what was heard", "Shruti-Sound-Sha256");
  }
}

/**
 * A request handler for the sink. Options:
 *
 * - keep(meta, wav): the host's callback, or an adapter `{ keep }` (fileArchive,
 *   smritiArchive). `wav` is a readable stream of the part's WAV, whose digests were checked
 *   before the call. It resolves with 204 (kept: the hub lets the sound go) or 410 (gone: not
 *   wanted, after consent was withdrawn, say), or throws (503: the hub posts it again later).
 *   Posted again, a part has the same `sha256`: keep it idempotently by `(dictationId, part,
 *   sha256)`.
 * - token: the profile's `forward_sound.token_env` token, a list while rotating, or null
 * - timeoutMs: the callback's deadline (4500; keep it under the profile's `timeout_ms`)
 * - onError(error, meta): hears of a callback that threw, ran late or answered badly
 *
 * `meta` is `{ dictationId, part, partStart, sha256, soundSha256, tenant, onBehalfOf,
 * traceparent, bytes, signal }`, `signal` aborted at the deadline. The same part posted again
 * while its first post is still being kept waits for that one instead of keeping it twice.
 */
export function soundSink(options) {
  const { token, timeoutMs = 4500, bytesMax = SOUND_BYTES_MAX, onError } = options;
  const given = options.keep ?? options.archive;
  const keep = typeof given === "function" ? given : given?.keep?.bind(given);
  if (typeof keep !== "function") throw new TypeError("keep: expected keep(meta, wav) or { keep }");
  const tokens = tokensOf(token, "soundSink token");
  const told = onError ?? (() => {});
  const inFlight = new Map();
  return async (request, response) => {
    if (request.method !== "POST") return reply(response, 405, undefined, { allow: "POST" });
    if (tokens && !bearerMatches(request.headers.authorization, tokens))
      return reply(response, 401);
    let meta;
    let wav;
    try {
      meta = namesOf(request.headers);
      wav = await readBody(request, bytesMax);
      checkDigests(wav, meta);
      meta.bytes = wav.length;
    } catch (error) {
      const status = error instanceof WireError ? error.status : 400;
      return reply(response, status, { problem: error.message, path: error.path ?? "" });
    }
    const key = `${meta.dictationId}\u0000${meta.part}\u0000${meta.sha256}`;
    let kept = inFlight.get(key);
    if (!kept) {
      kept = withDeadline(timeoutMs, (signal) =>
        keep({ ...meta, signal }, Readable.from([wav])),
      ).finally(() => inFlight.delete(key));
      inFlight.set(key, kept);
    }
    try {
      const outcome = await kept;
      if (outcome === 204 || outcome === "kept") return reply(response, 204);
      if (outcome === 410 || outcome === "gone") return reply(response, 410);
      throw new TypeError(`keep answered ${JSON.stringify(outcome)}, not 204 or 410`);
    } catch (error) {
      told(error, meta);
      const problem = error instanceof DeadlineError ? "timeout" : "archive";
      return reply(response, 503, { problem, path: "" }, { "retry-after": "1" });
    }
  };
}

/** Reads a part's WAV stream into one buffer, refusing more than `max` bytes. */
export async function wavBytes(wav, max = SOUND_BYTES_MAX) {
  if (Buffer.isBuffer(wav)) return wav;
  const chunks = [];
  let size = 0;
  for await (const chunk of wav) {
    size += chunk.length;
    if (size > max) throw new RangeError("the part is larger than allowed");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
