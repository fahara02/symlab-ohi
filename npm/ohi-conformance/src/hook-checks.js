// The checks of the hooks, made exactly as the hub calls them (Shruti's docs/host-api.md):
// identify, authorise and vocabulary, their shapes, their refusals, the token, the hub's
// deadline and the traceparent the hub sends to the vocabulary hook.

import { randomBytes } from "node:crypto";
import { postJson } from "./http.js";

const REASON = /^[A-Za-z0-9_-]{1,64}$/;
const isName = (v) =>
  typeof v === "string" && v.length > 0 && [...v].length <= 128 && !/\p{Cc}/u.test(v);
const refusedCaller = (status) => status === 401 || status === 403;

/** A fresh traceparent, as the hub's span of a dictation's trace. */
export function freshTraceparent() {
  return `00-${randomBytes(16).toString("hex")}-${randomBytes(8).toString("hex")}-01`;
}

/** Runs the hook checks; `note(id, name, pass, found)` and `skip(id, name, why)` record them. */
export async function hookChecks(binding, { note, skip }) {
  const { hooksUrl, token, hubTimeoutMs } = binding;
  const at = (hook) => `${hooksUrl}/${hook}`;
  const timings = [];
  const send = async (hook, body, auth = token, headers = {}) => {
    const answer = await postJson(at(hook), body, auth, headers);
    timings.push([hook, answer.ms, answer.status]);
    return answer;
  };
  const wrong = `wrong-${randomBytes(12).toString("hex")}`;

  for (const hook of ["identify", "authorise", "vocabulary"]) {
    // A body the binding would answer 2xx were the token not checked: a fresh ticket, a whole ask.
    const body = async () => ({
      token: hook === "identify" ? await binding.ticket() : "x",
      dictationId: "conformance-0000",
      principal: "conformance",
      ask: { kind: "open", profile: "conformance", role: "viewer" },
    });
    const none = await send(hook, await body(), null);
    const bad = await send(hook, await body(), wrong);
    const pass = none.status === 401 && bad.status === 401;
    if (hook === "vocabulary" && none.status === 404 && bad.status === 404) {
      skip(
        "H01-vocabulary",
        "the vocabulary hook refuses a call without the hub's token",
        "not served",
      );
      continue;
    }
    note(`H01-${hook}`, `the ${hook} hook refuses a call without the hub's token (401)`, pass, [
      none.status,
      bad.status,
    ]);
  }

  let r = await send("identify", {
    token: `unknown-${randomBytes(8).toString("hex")}`,
    peer: "127.0.0.1:1",
  });
  note("H02", "identify refuses an unknown ticket (401 or 403)", refusedCaller(r.status), r.status);

  const ticket = await binding.ticket();
  r = await send("identify", { token: ticket, peer: "127.0.0.1:1" });
  const who = r.status === 200 ? r.json : null;
  const fits =
    isName(who?.principal) &&
    [who?.onBehalfOf, who?.tenant].every((v) => v === undefined || v === null || isName(v));
  note(
    "H03",
    "identify names a known ticket: a principal (and person, tenant) the hub takes",
    r.status === 200 && fits,
    { status: r.status, body: r.json },
  );

  r = await send("identify", { token: ticket, peer: "127.0.0.1:1" });
  note("H04", "a ticket works once", refusedCaller(r.status), r.status);

  r = await send("identify", { token: 42 });
  note(
    "H05",
    "identify refuses a body that does not fit, never naming a caller",
    r.status !== 200 && r.status !== 0,
    r.status,
  );

  const principal = who?.principal ?? "conformance";
  const caller = { principal, onBehalfOf: who?.onBehalfOf ?? null, tenant: who?.tenant ?? null };
  r = await send("authorise", { ...caller, ask: { kind: "launch", role: "pilot" } });
  note(
    "H06",
    "authorise says no to an ask it does not know",
    r.status !== 200 || r.json?.allow === false,
    { status: r.status, body: r.json },
  );

  r = await send("authorise", {
    ...caller,
    ask: {
      kind: "attach",
      dictationId: `no-such-${randomBytes(8).toString("hex")}`,
      role: "speaker",
    },
  });
  const shape =
    typeof r.json?.allow === "boolean" &&
    (r.json.reason === undefined || REASON.test(r.json.reason));
  note(
    "H07",
    "authorise answers 200 with allow as a boolean and a reason that fits",
    r.status === 200 && shape,
    { status: r.status, body: r.json },
  );
  note(
    "H08",
    "authorise refuses a dictation the caller has no right to",
    r.json?.allow === false,
    r.json,
  );

  r = await send("authorise", { ask: { kind: "open", profile: "x", role: "speaker" } });
  note(
    "H09",
    "authorise never allows a body without a principal",
    r.json?.allow !== true,
    r.status,
  );

  const open =
    binding.open ??
    (binding.openProfile && who ? { ...caller, profile: binding.openProfile } : null);
  if (open) {
    const { profile, ...who2 } = open;
    r = await send("authorise", {
      onBehalfOf: null,
      tenant: null,
      ...who2,
      ask: { kind: "open", profile, role: "speaker" },
    });
    note(
      "H10",
      "authorise allows the open the binding says it allows",
      r.json?.allow === true,
      r.json,
    );
  } else skip("H10", "authorise allows the open the binding says it allows", "no open ask given");

  await vocabularyChecks(binding, send, { note, skip });

  const slow = timings.filter(([, ms]) => ms > hubTimeoutMs);
  note(
    "H13",
    `every hook answered within the hub's timeout (${hubTimeoutMs} ms)`,
    slow.length === 0,
    slow.map(([hook, ms]) => `${hook} ${Math.round(ms)} ms`),
  );
  return who;
}

async function vocabularyChecks(binding, send, { note, skip }) {
  const trace = freshTraceparent();
  const r = await send(
    "vocabulary",
    { dictationId: binding.dictationId ?? "conformance-0000" },
    binding.token,
    { traceparent: trace },
  );
  if (r.status === 404) {
    skip("H11", "vocabulary answers words the hub takes", "not served");
    skip("H12", "the hub's traceparent reaches the vocabulary callback", "not served");
    return;
  }
  const words = r.json?.words;
  const good =
    Array.isArray(words) &&
    words.length <= 200 &&
    words.every(
      (w) => typeof w === "string" && w.length > 0 && [...w].length <= 64 && !/\p{Cc}/u.test(w),
    );
  note(
    "H11",
    "vocabulary answers 200 with at most 200 words of 1 to 64 characters",
    r.status === 200 && good,
    { status: r.status, words: Array.isArray(words) ? words.length : words },
  );
  if (!binding.traces) {
    skip("H12", "the hub's traceparent reaches the vocabulary callback", "no way to read traces");
    return;
  }
  const seen = (await binding.traces()) ?? [];
  note("H12", "the hub's traceparent reaches the vocabulary callback", seen.includes(trace), {
    sent: trace,
    seen: seen.slice(-3),
  });
}
