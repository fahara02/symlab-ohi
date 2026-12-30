// The host's hooks, as Ohi's server calls them (Shruti's docs/host-api.md): identify, authorise
// and vocabulary. A binding writes plain functions; this turns them into the HTTP endpoints. It
// checks the hub's token before reading a body, validates every request, gives each callback a
// typed target, a deadline and the hub's traceparent, and maps every failure to an answer the
// hub reads as a safe "no".

import { rankTerms, VOCABULARY_MAX } from "./vocabulary.js";
import {
  DeadlineError,
  REASON,
  WireError,
  bearerMatches,
  isName,
  parseTraceparent,
  readObject,
  reply,
  tokensOf,
  withDeadline,
} from "./wire.js";

const ROLES = ["speaker", "editor", "viewer"];

/**
 * What an ask is about, or null for an ask this binding does not know.
 * - { kind: "open", profile, role }: a new dictation of a profile.
 * - { kind: "dictation", dictationId, role, message }: an existing dictation (attach, or a
 *   message in a session when `message`).
 */
export function targetOf(ask) {
  const role = ask?.role;
  if (!ROLES.includes(role)) return null;
  if (ask.kind === "open" && isName(ask.profile))
    return { kind: "open", profile: ask.profile, role };
  if ((ask.kind === "attach" || ask.kind === "message") && isName(ask.dictationId)) {
    const message = ask.kind === "message";
    return { kind: "dictation", dictationId: ask.dictationId, role, message };
  }
  return null;
}

/** The longest ticket read, in characters; a longer one is refused unread. */
const TICKET_CHARS_MAX = 8192;

const optionalName = (value) => value === undefined || value === null || isName(value);

/** What every callback is given besides its own fields: the hub's trace and the deadline. */
function contextOf(request, signal) {
  const trace = parseTraceparent(request.headers.traceparent);
  return { traceparent: trace?.value ?? null, trace, signal };
}

/** The hook a path names: `<prefix>/<hook>`, or `/<hook>` where a router took the prefix off. */
function hookName(path, prefix) {
  const rest = path.startsWith(`${prefix}/`) ? path.slice(prefix.length) : path;
  return /^\/[a-z]+$/.test(rest) ? rest : null;
}

/** The body: already parsed by a framework (Express's `json()`), or read here. */
function bodyOf(request) {
  const parsed = request.body;
  if (parsed !== null && typeof parsed === "object" && !Buffer.isBuffer(parsed)) {
    if (Array.isArray(parsed)) throw new WireError(400, "expected a JSON object");
    return parsed;
  }
  return readObject(request);
}

/**
 * A plain `(request, response)` handler, for `http.createServer` or Express (`app.use("/hooks",
 * handler)`, with or without `express.json()` before it), serving `/identify`, `/authorise` and
 * `/vocabulary` under `prefix`. Each callback is an async function of one object:
 *
 * - identify({ token, peer, traceparent, signal }) → { principal, onBehalfOf?, tenant? } | null
 * - authorise({ principal, onBehalfOf, tenant, ask, target, traceparent, signal })
 *   → true | false | { allow, reason? }; `ask` as the hub sent it, `target` its typed reading
 * - vocabulary({ dictationId, traceparent, signal }) → terms (optional): strings or
 *   { text, id?, prior? }, or { terms, priors }; ranked by prior, cut to `vocabularyLimit` (200)
 *
 * The host runs its own tenant scope inside them. `traceparent` is the hub's (it sends one to
 * the vocabulary hook) or null; `signal` is aborted at the deadline. Options besides:
 *
 * - token: the hub's hook token (`whichtoken_env`), a list while rotating, or null for none
 * - timeoutMs: each callback's deadline (1500; keep it under the hub's `timeout_ms`)
 * - onError(error, { hook }): hears of a callback that threw, timed out or answered badly
 */
export function hooksHandler(options) {
  const { identify, authorise, vocabulary, prefix = "/hooks", timeoutMs = 1500 } = options;
  const { vocabularyLimit = VOCABULARY_MAX, onError = () => {} } = options;
  if (typeof identify !== "function" || typeof authorise !== "function") {
    throw new TypeError("identify and authorise are required");
  }
  if (vocabulary !== undefined && typeof vocabulary !== "function") {
    throw new TypeError("vocabulary must be a function");
  }
  const tokens = tokensOf(options.token, "hooksHandler token");
  const hooks = {
    "/identify": (body, ctx) => identifyCall(identify, body, ctx),
    "/authorise": (body, ctx) => authoriseCall(authorise, body, ctx),
    "/vocabulary":
      vocabulary && ((body, ctx) => vocabularyCall(vocabulary, body, ctx, vocabularyLimit)),
  };
  return async (request, response) => {
    const path = (request.url ?? "").split("?")[0];
    const name = hookName(path, prefix);
    const hook = name !== null && Object.hasOwn(hooks, name) ? hooks[name] : undefined;
    if (!hook) return reply(response, 404, { problem: "not found", path });
    if (request.method !== "POST") {
      return reply(response, 405, { problem: "POST only", path }, { allow: "POST" });
    }
    if (tokens && !bearerMatches(request.headers.authorization, tokens)) {
      return reply(response, 401, { problem: "token", path: "" });
    }
    let body;
    try {
      body = await bodyOf(request);
    } catch (error) {
      const status = error instanceof WireError ? error.status : 400;
      return reply(response, status, { problem: error.message, path: "" });
    }
    const which = name.slice(1);
    try {
      const [status, value] = await withDeadline(timeoutMs, (signal) =>
        hook(body, contextOf(request, signal)),
      );
      return reply(response, status, value);
    } catch (error) {
      if (error instanceof WireError) {
        return reply(response, error.status, { problem: error.problem, path: error.path });
      }
      onError(error, { hook: which });
      return reply(response, ...failure(which, error));
    }
  };
}

/** How a callback that threw or ran late is answered: always a "no" the hub understands. */
function failure(hook, error) {
  const late = error instanceof DeadlineError;
  if (hook === "authorise") {
    return [200, { allow: false, reason: late ? "hostTimeout" : "hostError" }];
  }
  if (error instanceof BadAnswer) return [500, { problem: "badAnswer", path: error.path }];
  return [503, { problem: late ? "timeout" : "hostError", path: "" }];
}

/** The binding answered with something the hub would not take. */
class BadAnswer extends Error {
  constructor(path) {
    super(`the binding's answer does not fit at ${path}`);
    this.name = "BadAnswer";
    this.path = path;
  }
}

async function identifyCall(identify, body, ctx) {
  const ticket = body.token;
  if (typeof ticket !== "string") throw new WireError(400, "expected a string", "token");
  if (ticket.length > TICKET_CHARS_MAX) throw new WireError(400, "too long", "token");
  const peer = body.peer ?? null;
  if (peer !== null && (typeof peer !== "string" || peer.length > 64)) {
    throw new WireError(400, "expected an address or null", "peer");
  }
  if (ticket === "") return [401, { problem: "unknown" }];
  const who = await identify({ token: ticket, peer, ...ctx });
  if (!who) return [401, { problem: "unknown" }];
  if (!isName(who.principal)) throw new BadAnswer("principal");
  const out = { principal: who.principal };
  for (const key of ["onBehalfOf", "tenant"]) {
    if (who[key] === undefined || who[key] === null) continue;
    if (!isName(who[key])) throw new BadAnswer(key);
    out[key] = who[key];
  }
  return [200, out];
}

async function authoriseCall(authorise, body, ctx) {
  if (!isName(body.principal)) throw new WireError(400, "expected a name", "principal");
  for (const key of ["onBehalfOf", "tenant"]) {
    if (!optionalName(body[key])) throw new WireError(400, "expected a name or null", key);
  }
  if (body.ask === null || typeof body.ask !== "object") {
    throw new WireError(400, "expected an object", "ask");
  }
  const target = targetOf(body.ask);
  if (!target) return [200, { allow: false, reason: "unknownAsk" }];
  const answer = await authorise({
    principal: body.principal,
    onBehalfOf: body.onBehalfOf ?? null,
    tenant: body.tenant ?? null,
    ask: body.ask,
    target,
    ...ctx,
  });
  if (answer === true || answer?.allow === true) return [200, { allow: true }];
  const reason =
    typeof answer?.reason === "string" && REASON.test(answer.reason) ? answer.reason : null;
  return [200, reason ? { allow: false, reason } : { allow: false }];
}

async function vocabularyCall(vocabulary, body, ctx, limit) {
  if (!isName(body.dictationId)) throw new WireError(400, "expected a dictation id", "dictationId");
  const given = await vocabulary({ dictationId: body.dictationId, ...ctx });
  if (given === null || given === undefined) return [200, { words: [] }];
  const terms = Array.isArray(given) ? given : given.terms;
  if (!Array.isArray(terms)) throw new BadAnswer("words");
  return [200, { words: rankTerms(terms, { limit, priors: given.priors }) }];
}
