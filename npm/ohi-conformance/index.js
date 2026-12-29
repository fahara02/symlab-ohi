// The Ohi conformance suite, first slice: what every host binding must do, checked against the
// binding's own endpoints exactly as the Ohi server calls them. Each check has a name and says
// what it found; a binding passes when every check passes.

import { createHash } from "node:crypto";

const json = (url, body, token) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });

/**
 * Runs the checks. `binding`: { hooksUrl, soundUrl?, token, knownTicket: () => Promise<string> }
 * (a fresh valid ticket for each call). Resolves with [{ name, pass, found }].
 */
export async function check(binding) {
  const results = [];
  const note = (name, pass, found) => results.push({ name, pass, found });
  const { hooksUrl, token } = binding;

  let r = await json(`${hooksUrl}/identify`, { token: "not-a-ticket", peer: "203.0.113.1:1" }, token);
  note("identify refuses an unknown ticket with 401", r.status === 401, r.status);

  const ticket = await binding.knownTicket();
  r = await json(`${hooksUrl}/identify`, { token: ticket, peer: "203.0.113.1:1" }, token);
  const who = r.status === 200 ? await r.json() : null;
  note("identify names a known ticket's principal", typeof who?.principal === "string" && who.principal !== "", r.status);

  r = await json(`${hooksUrl}/identify`, { token: ticket, peer: "203.0.113.1:1" }, token);
  note("a ticket works once", r.status === 401, r.status);

  r = await json(`${hooksUrl}/identify`, { token: await binding.knownTicket() }, "wrong-token");
  note("the hooks refuse a call without the hub's token", r.status === 401, r.status);

  r = await json(`${hooksUrl}/authorise`, { principal: who?.principal ?? "x", ask: { kind: "launch", role: "pilot" } }, token);
  const odd = r.status === 200 ? await r.json() : null;
  note("authorise says no to an ask it does not know", odd?.allow === false, odd);

  r = await json(`${hooksUrl}/authorise`, { principal: who?.principal ?? "x", onBehalfOf: who?.onBehalfOf, tenant: who?.tenant,
    ask: { kind: "attach", dictationId: "no-such-dictation-0000", role: "speaker" } }, token);
  const unknown = r.status === 200 ? await r.json() : null;
  note("authorise answers allow as a boolean, with a reason that fits", typeof unknown?.allow === "boolean"
    && (unknown.reason === undefined || /^[A-Za-z0-9_-]{1,64}$/.test(unknown.reason)), unknown);

  if (binding.soundUrl) {
    const wav = Buffer.from("RIFF conformance");
    const sha = createHash("sha256").update(wav).digest("hex");
    const send = (hash) => fetch(binding.soundUrl, { method: "POST", body: wav, headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}), "shruti-dictation": "conformance-0000", "shruti-part": "0",
      "shruti-part-start": "0", "shruti-sha256": hash } });
    const first = await send(sha);
    const again = await send(sha);
    note("the sound sink keeps a part (2xx or 410)", first.status === 204 || first.status === 200 || first.status === 410, first.status);
    note("the same part sent again is answered the same (idempotent)", again.status === first.status, [first.status, again.status]);
    const bad = await send("0".repeat(64));
    note("the sound sink refuses a body whose hash does not match", bad.status === 400, bad.status);
  }
  return results;
}
