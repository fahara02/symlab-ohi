// The Ohi conformance kit: what every host binding must do, checked against the binding's own
// endpoints exactly as the Ohi server calls them. The hooks (shapes, refusals, the token, the
// deadline, traceparent), the sound sink (keeping before 2xx, idempotency, both digests) and the
// committer (exactly once through redelivery and a crash). Runs against a binding's URL or in
// process; a binding passes when no check fails.

import { committerChecks } from "./src/committer-checks.js";
import { hookChecks } from "./src/hook-checks.js";
import { serveHandler } from "./src/http.js";
import { probeBinding } from "./src/probe.js";
import { soundChecks } from "./src/sound-checks.js";

export { FakeHub } from "./src/fake-hub.js";
export { probeBinding } from "./src/probe.js";
export { conformanceWav } from "./src/sound-checks.js";
export { phrases } from "./src/committer-checks.js";

/**
 * Runs every check. `binding`:
 *
 * - url: the binding's base address (hooks at `url + hooksPath`, the sink at `url + soundPath`),
 *   or hooksUrl and soundUrl, or `hooks` and `sound`: request handlers, served here in process
 * - hooksPath ("/hooks"), soundPath ("/hooks/sound"; null when the binding keeps no sound)
 * - token: the hub's hook token; soundToken: the sink's (the hook token by default)
 * - ticket(): a fresh single-use ticket identify knows
 * - open: `{ principal, onBehalfOf?, tenant?, profile }`, an open the binding allows (optional)
 * - kept({ dictationId, part, sha256 }) → { kept, traceparent } (optional)
 * - traces() → the traceparents the hooks were given (optional)
 * - stored(dictationId) → [{ seq, traceparent? }] and committer: { start({ adminUrl,
 *   adminToken }), stop() } (optional; the committer checks need both)
 * - probe: a probe URL that gives any of the four above (see src/probe.js)
 *
 * `options`: hubTimeoutMs (2000, the hub's `timeout_ms`), committerWaitMs (15000). Resolves
 * with `{ pass, results: [{ id, name, pass, found, skipped }], counts }`.
 */
export async function runConformance(binding, options = {}) {
  const { hubTimeoutMs = 2000, committerWaitMs = 15_000 } = options;
  const served = [];
  const results = [];
  const note = (id, name, pass, found) => results.push({ id, name, pass: Boolean(pass), found });
  const skip = (id, name, why) => results.push({ id, name, pass: true, skipped: why });
  try {
    const plan = await planOf(binding, served, hubTimeoutMs);
    const who = await hookChecks(plan, { note, skip });
    if (plan.soundUrl) await soundChecks(plan, who, { note, skip });
    else skip("S00", "the sound sink checks", "no sound sink given");
    await committerChecks(plan, { note, skip }, { waitMs: committerWaitMs });
  } finally {
    for (const one of served) await one.close();
  }
  const failed = results.filter((r) => !r.pass).length;
  const skipped = results.filter((r) => r.skipped).length;
  const counts = {
    checks: results.length,
    failed,
    skipped,
    passed: results.length - failed - skipped,
  };
  return { pass: failed === 0, results, counts };
}

/** Where to call and what the binding offers, with in-process handlers served. */
async function planOf(binding, served, hubTimeoutMs) {
  const plan = { ...binding, hubTimeoutMs, soundToken: binding.soundToken ?? binding.token };
  const base = binding.url?.replace(/\/$/, "");
  const hooksPath = binding.hooksPath ?? "/hooks";
  const soundPath = binding.soundPath === undefined ? "/hooks/sound" : binding.soundPath;
  if (binding.hooks) {
    const one = await serveHandler(binding.hooks);
    served.push(one);
    plan.hooksUrl = `${one.url}${hooksPath}`;
  } else plan.hooksUrl = binding.hooksUrl ?? `${base}${hooksPath}`;
  if (binding.sound) {
    const one = await serveHandler(binding.sound);
    served.push(one);
    plan.soundUrl = one.url;
  } else plan.soundUrl = binding.soundUrl ?? (base && soundPath ? `${base}${soundPath}` : null);
  if (!plan.hooksUrl || plan.hooksUrl.startsWith("undefined")) {
    throw new TypeError("give the binding's url, hooksUrl, or hooks handler");
  }
  if (binding.probe) {
    const probe = probeBinding(binding.probe, binding.probeToken ?? binding.token);
    const offers = await probe.offers();
    plan.ticket ??= probe.ticket;
    if (offers.kept) plan.kept ??= probe.kept;
    if (offers.traces) plan.traces ??= probe.traces;
    if (offers.stored) {
      plan.stored ??= probe.stored;
      plan.committer ??= probe.committer;
    }
  }
  if (typeof plan.ticket !== "function") throw new TypeError("ticket() or a probe is required");
  return plan;
}

/** The results as lines for a terminal: one per check, then the counts. */
export function formatResults({ results, counts }) {
  const lines = results.map((r) => {
    const mark = r.skipped ? "skip" : r.pass ? "ok  " : "FAIL";
    const tail = r.skipped
      ? `  (${r.skipped})`
      : r.pass
        ? ""
        : `  found: ${JSON.stringify(r.found)}`;
    return `${mark} ${r.id.padEnd(14)} ${r.name}${tail}`;
  });
  lines.push(`${counts.passed} passed, ${counts.failed} failed, ${counts.skipped} skipped`);
  return lines.join("\n");
}

/** The first slice's entry point, kept: the hooks and sound checks only. */
export async function check({ hooksUrl, soundUrl, token, knownTicket }) {
  const { results } = await runConformance({ hooksUrl, soundUrl, token, ticket: knownTicket });
  return results.filter((r) => !r.skipped).map(({ name, pass, found }) => ({ name, pass, found }));
}
