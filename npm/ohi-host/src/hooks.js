// The host's hooks, as Ohi's server calls them (Shruti's docs/host-api.md): identify, authorise
// and vocabulary. A binding writes three functions; this turns them into the HTTP endpoints,
// with a typed Target in place of the raw ask, and answers every malformed or slow call with a
// safe "no".

/**
 * What an ask is about.
 * - { kind: "open", profile, role }: a new dictation of a profile.
 * - { kind: "dictation", dictationId, role, message: boolean }: an existing dictation (attach, or
 *   a message in a session, when `message`).
 */
export function targetOf(ask) {
  const role = ask?.role;
  if (!["speaker", "editor", "viewer"].includes(role)) return null;
  if (ask.kind === "open" && typeof ask.profile === "string") return { kind: "open", profile: ask.profile, role };
  if ((ask.kind === "attach" || ask.kind === "message") && typeof ask.dictationId === "string") {
    return { kind: "dictation", dictationId: ask.dictationId, role, message: ask.kind === "message" };
  }
  return null;
}

const REASON = /^[A-Za-z0-9_-]{1,64}$/;

async function readJson(request, max = 16 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > max) throw new Error("too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function reply(response, status, value) {
  const body = value === undefined ? "" : JSON.stringify(value);
  response.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  response.end(body);
}

/** Equal without telling how far they matched. */
function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let seen = 0;
  for (let i = 0; i < a.length; i++) seen |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return seen === 0;
}

/**
 * A request handler (for `http.createServer`) serving the hooks at `/identify`, `/authorise` and
 * `/vocabulary` under `prefix`.
 *
 * - identify(token, peer) → { principal, onBehalfOf?, tenant? } | null
 * - authorise({ principal, onBehalfOf, tenant }, target) → true | false | { allow, reason? }
 * - vocabulary(dictationId) → string[] (optional)
 *
 * `token`: the hub's hook token (`hook_token_env`); every call must carry it.
 */
export function hooksHandler({ identify, authorise, vocabulary, token, prefix = "/hooks" }) {
  if (typeof identify !== "function" || typeof authorise !== "function") throw new TypeError("identify and authorise are required");
  return async (request, response) => {
    const path = request.url?.split("?")[0] ?? "";
    if (request.method !== "POST" || !path.startsWith(prefix)) return reply(response, 404, { problem: "not found" });
    if (token !== undefined && !same(request.headers.authorization, `Bearer ${token}`)) return reply(response, 401, { problem: "token" });
    let body;
    try {
      body = await readJson(request);
    } catch {
      return reply(response, 400, { problem: "expected a JSON body" });
    }
    try {
      const name = path.slice(prefix.length);
      if (name === "/identify") return await identifyCall(response, identify, body);
      if (name === "/authorise") return await authoriseCall(response, authorise, body);
      if (name === "/vocabulary" && vocabulary) return reply(response, 200, { words: (await vocabulary(body.dictationId)) ?? [] });
      return reply(response, 404, { problem: "not found" });
    } catch {
      // A binding that throws says no.
      return reply(response, path.endsWith("/identify") ? 401 : 200, path.endsWith("/identify") ? { problem: "unknown" } : { allow: false, reason: "hostError" });
    }
  };
}

async function identifyCall(response, identify, body) {
  const who = await identify(String(body.token ?? ""), body.peer ?? null);
  if (!who || typeof who.principal !== "string" || who.principal === "") return reply(response, 401, { problem: "unknown" });
  const out = { principal: who.principal };
  if (typeof who.onBehalfOf === "string") out.onBehalfOf = who.onBehalfOf;
  if (typeof who.tenant === "string") out.tenant = who.tenant;
  return reply(response, 200, out);
}

async function authoriseCall(response, authorise, body) {
  const target = targetOf(body.ask);
  if (!target) return reply(response, 200, { allow: false, reason: "unknownAsk" });
  const caller = { principal: body.principal, onBehalfOf: body.onBehalfOf ?? null, tenant: body.tenant ?? null };
  const answer = await authorise(caller, target);
  if (answer === true) return reply(response, 200, { allow: true });
  const reason = typeof answer?.reason === "string" && REASON.test(answer.reason) ? answer.reason : undefined;
  if (answer?.allow === true) return reply(response, 200, { allow: true });
  return reply(response, 200, reason ? { allow: false, reason } : { allow: false });
}
