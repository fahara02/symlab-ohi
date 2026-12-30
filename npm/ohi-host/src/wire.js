// What every endpoint of the binding shares on the wire: reading a bounded body, answering
// JSON, the hub's token check in constant time, names as the hub takes them, deadlines, and the
// W3C traceparent the hub sends.

import { createHash, timingSafeEqual } from "node:crypto";

/** A body too large, or not what was expected; `status` is the answer to give. */
export class WireError extends Error {
  constructor(status, problem, path = "") {
    super(problem);
    this.name = "WireError";
    this.status = status;
    this.problem = problem;
    this.path = path;
  }
}

/** Reads the whole body, refusing more than `max` bytes. */
export async function readBody(request, max) {
  const declared = Number(request.headers["content-length"]);
  if (Number.isFinite(declared) && declared > max) throw new WireError(413, "body too large");
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > max) throw new WireError(413, "body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Reads a JSON object body of at most `max` bytes. */
export async function readObject(request, max = 16 * 1024) {
  const bytes = await readBody(request, max);
  let value;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new WireError(400, "expected a JSON object");
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new WireError(400, "expected a JSON object");
  }
  return value;
}

/** Answers with a JSON body, or none when `value` is undefined. */
export function reply(response, status, value, headers = {}) {
  if (response.headersSent) return;
  const body = value === undefined ? "" : JSON.stringify(value);
  const head = { "cache-control": "no-store", ...headers };
  if (value !== undefined) head["content-type"] = "application/json";
  head["content-length"] = Buffer.byteLength(body);
  response.writeHead(status, head);
  response.end(body);
}

const digest = (text) => createHash("sha256").update(String(text)).digest();

/**
 * Whether the request carries `Bearer <token>` for one of `tokens` (several while a token is
 * rotated). Compared in constant time over digests, so neither length nor prefix leaks.
 */
export function bearerMatches(header, tokens) {
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return false;
  const given = digest(header.slice("Bearer ".length));
  let ok = false;
  for (const token of tokens) ok = timingSafeEqual(given, digest(token)) || ok;
  return ok;
}

/**
 * The hub's token option, checked: a string (or a list while rotating) of at least 16
 * characters, or null to turn the check off on purpose. Undefined is a mistake.
 */
export function tokensOf(token, what) {
  if (token === null) return null;
  const list = Array.isArray(token) ? token : [token];
  if (list.length === 0 || list.some((t) => typeof t !== "string" || t.length < 16)) {
    throw new TypeError(
      `${what}: expected the hub's token (at least 16 characters), or null to check none`,
    );
  }
  return list;
}

/** A name as the hub takes it from a host: 1 to 128 characters, no control character. */
export function isName(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    [...value].length <= 128 &&
    !/\p{Cc}/u.test(value)
  );
}

/** A refusal reason: 1 to 64 letters, digits, `-` or `_`. */
export const REASON = /^[A-Za-z0-9_-]{1,64}$/;

/** Lowercase hex SHA-256. */
export const SHA256_HEX = /^[0-9a-f]{64}$/;

const TRACEPARENT = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;

/**
 * A W3C traceparent, parsed: `{ traceId, parentId, flags, sampled, value }`, or null for
 * anything that does not fit (version 00, lowercase hex, no id all zero), as the standard says.
 */
export function parseTraceparent(value) {
  if (typeof value !== "string") return null;
  const found = TRACEPARENT.exec(value.trim());
  if (!found) return null;
  const [, traceId, parentId, flags] = found;
  if (/^0+$/.test(traceId) || /^0+$/.test(parentId)) return null;
  const sampled = (parseInt(flags, 16) & 1) === 1;
  return { traceId, parentId, flags, sampled, value: value.trim() };
}

/**
 * Runs `work(signal)` with a deadline: resolves with its result, or rejects with a
 * `DeadlineError` after `ms` (the signal is aborted then, for work that can stop).
 */
export async function withDeadline(ms, work) {
  const controller = new AbortController();
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new DeadlineError(ms));
    }, ms);
  });
  try {
    return await Promise.race([Promise.resolve().then(() => work(controller.signal)), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** A callback that did not answer within its deadline. */
export class DeadlineError extends Error {
  constructor(ms) {
    super(`no answer within ${ms} ms`);
    this.name = "DeadlineError";
    this.ms = ms;
  }
}
