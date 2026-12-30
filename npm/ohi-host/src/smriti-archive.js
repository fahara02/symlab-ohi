// A sound archive adapter for Smriti, Symlab's archive: each part is uploaded to the daemon's
// intake (`POST /v1/offer/upload`) with its labels and its SHA-256, which Smriti checks against
// the bytes. "kept" is said only on a receipt: an outcome of `accepted` or `already_accepted`
// for the object whose id is the part's digest. Every upload has an idempotency key made from
// the part, so a part posted again by the hub is offered again safely.

import { createHash } from "node:crypto";
import { request as httpRequest } from "node:http";
import { readFile } from "node:fs/promises";
import { childTraceparent } from "./nadi.js";
import { wavBytes } from "./sound.js";

/** Smriti's label rules: keys of `a-z0-9._-` from a letter or digit, values without controls. */
const LABEL_KEY = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const LABELS_MAX = 32;

/** A failed upload: Smriti's error `code` (or `not_accepted`, `wrong_object`), and `retryable`. */
export class SmritiError extends Error {
  constructor(status, code, message, retryable) {
    super(`smriti answered ${status}: ${code}${message ? ` (${message})` : ""}`);
    this.name = "SmritiError";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

/** Checks labels against Smriti's rules; throws a TypeError naming the first that breaks one. */
export function checkLabels(labels) {
  const entries = Object.entries(labels);
  if (entries.length > LABELS_MAX) throw new TypeError(`at most ${LABELS_MAX} labels`);
  for (const [key, value] of entries) {
    if (!LABEL_KEY.test(key))
      throw new TypeError(`label key ${JSON.stringify(key)} breaks the rules`);
    const bytes = Buffer.byteLength(String(value));
    if (typeof value !== "string" || bytes < 1 || bytes > 256 || /\p{Cc}/u.test(value)) {
      throw new TypeError(`label ${key}: expected 1 to 256 bytes without control characters`);
    }
  }
  return labels;
}

/** The labels a part carries in Smriti, before the host's own. */
export function soundLabels(part) {
  const labels = {
    "ohi.kind": "sound",
    "ohi.dictation": part.dictationId,
    "ohi.part": String(part.part),
  };
  if (part.partStart !== null && part.partStart !== undefined) {
    labels["ohi.part-start"] = String(part.partStart);
  }
  if (part.soundSha256) labels["ohi.sound-sha256"] = part.soundSha256;
  if (part.tenant) labels["ohi.tenant"] = part.tenant;
  if (part.onBehalfOf) labels["ohi.person"] = part.onBehalfOf;
  if (part.traceparent) labels["ohi.trace"] = part.traceparent;
  return labels;
}

/** The upload's idempotency key: the same part gives the same key. */
export function uploadKey(part) {
  const digest = createHash("sha256")
    .update(`${part.dictationId}\u0000${part.part}\u0000${part.sha256}`)
    .digest("hex");
  return `ohi:${digest}`;
}

function post({ url, socketPath, path, headers, body, timeoutMs, signal }) {
  return new Promise((resolve, reject) => {
    const target = url ? new URL(path, url) : null;
    const options = target
      ? { hostname: target.hostname, port: target.port, path: target.pathname }
      : { socketPath, path };
    const sent = httpRequest(
      { ...options, method: "POST", headers, timeout: timeoutMs, signal },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString("utf8") }),
        );
        res.on("error", reject);
      },
    );
    sent.on("timeout", () => sent.destroy(new Error(`no answer within ${timeoutMs} ms`)));
    sent.on("error", reject);
    sent.end(body);
  });
}

/**
 * `smritiArchive({ url | socketPath, token | tokenFile, labels?, gone?, timeoutMs? })`: an
 * adapter for `soundSink`. `url` is the daemon's loopback address (`http://127.0.0.1:<port>`,
 * from its `api.address`), or `socketPath` its unix socket. `labels(part)` adds the host's own
 * labels to those of `soundLabels`; `gone(part)` may say a part is not wanted (resolve true).
 * `keep(meta, wav)` resolves with 204 on Smriti's receipt, or 410 for a part not wanted.
 */
export function smritiArchive(options) {
  const { url, socketPath, labels: extra, gone, timeoutMs = 4000 } = options;
  if (!url === !socketPath) throw new TypeError("give exactly one of url or socketPath");
  if (!options.token === !options.tokenFile)
    throw new TypeError("give exactly one of token or tokenFile");
  let token = options.token ?? null;
  const tokenOf = async () => (token ??= (await readFile(options.tokenFile, "utf8")).trim());
  return {
    async keep(part, wav) {
      if (gone && (await gone(part))) return 410;
      const bytes = await wavBytes(wav);
      const signal = part.signal;
      const labels = checkLabels({ ...soundLabels(part), ...((await extra?.(part)) ?? {}) });
      const headers = {
        authorization: `Bearer ${await tokenOf()}`,
        "content-type": "audio/wav",
        "content-length": bytes.length,
        "idempotency-key": uploadKey(part),
        "smriti-sha256": part.sha256,
        "smriti-labels": JSON.stringify(labels),
        "smriti-origin": "ohi",
        "smriti-names": JSON.stringify([`${part.dictationId}/${part.part}.wav`]),
      };
      const trace = childTraceparent(part.traceparent);
      if (trace) headers.traceparent = trace;
      const path = "/v1/offer/upload";
      const answer = await post({ url, socketPath, path, headers, body: bytes, timeoutMs, signal });
      return receipt(answer, part);
    },
  };
}

/** 204 for a receipt of this part's object; a SmritiError for anything else. */
function receipt({ status, text }, part) {
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    // An answer that is not JSON is read by its status alone.
  }
  if (status !== 200) {
    const error = body?.error ?? {};
    const retryable = error.retryable ?? (status >= 500 || status === 409);
    throw new SmritiError(status, error.code ?? `http_${status}`, error.message, retryable);
  }
  if (body?.object !== part.sha256) {
    throw new SmritiError(status, "wrong_object", "the receipt names another object", false);
  }
  if (body.outcome === "accepted" || body.outcome === "already_accepted") return 204;
  throw new SmritiError(status, "not_accepted", "no place could take it", true);
}
