// Host-side term matching over committed phrases, through Nighantu, Shruti's term matcher
// (@fhr-den/symlab-shruti-nighantu, an optional peer dependency). Nighantu proposes the spans of
// a phrase that are probably a misheard term of the host's list; it never rewrites the text, and
// numbers, units and patterns of counts are only ever matched exactly, never loosely. Proposals
// are for the host to act on (to ask the person, say).

import { mergePriors, priorOf } from "./vocabulary.js";
import { describe, phraseKey } from "./commits.js";

const PACKAGE = "@fhr-den/symlab-shruti-nighantu";

/** Imports Nighantu, or throws an Error that says how to install it. */
export async function loadNighantu() {
  try {
    return await import(PACKAGE);
  } catch (cause) {
    throw new Error(`term matching needs ${PACKAGE}: npm install ${PACKAGE}`, { cause });
  }
}

/**
 * The host's terms with a caller's priors on them: a term's prior becomes `priors[id]` when
 * given, else stays its own. `priors` is a Map or object of term id to prior, such as
 * `mergePriors(tenantPriors, personPriors)`.
 */
export function withPriors(terms, priors) {
  const merged = mergePriors(priors);
  return terms.map((term) =>
    merged.has(term.id)
      ? { ...term, prior: merged.get(term.id) }
      : { ...term, prior: priorOf(term.prior) },
  );
}

/**
 * A matcher of committed phrases. Options:
 *
 * - terms(who) → Nighantu terms `{ id, text, aliases?, prior? }` for a caller, where `who` is
 *   `{ dictationId, tenant, onBehalfOf }`
 * - priors(who) → priors by term id for that caller (optional; applied with `withPriors`)
 * - cacheKey(who): which callers share a lexicon (tenant and person by default)
 * - settings: Nighantu's find settings; units: units besides its defaults
 * - nighantu: the module itself (loaded on first use when left out)
 * - cacheSize (64) and cacheMs (60 s) bound the lexicons kept
 *
 * `match(commit)` resolves with `{ dictationId, seq, part, phraseKey, text, fromUnvoiced,
 * traceparent, proposals }` for a phrase with text and at least one proposal, else null.
 */
export function termMatcher(options) {
  const { terms, priors, settings, units, cacheSize = 64, cacheMs = 60_000 } = options;
  const keyOf = options.cacheKey ?? ((who) => `${who.tenant ?? ""}\u0000${who.onBehalfOf ?? ""}`);
  if (typeof terms !== "function") throw new TypeError("terms(who) is required");
  let module = options.nighantu ?? null;
  const kept = new Map();

  async function lexiconFor(who) {
    const key = keyOf(who);
    const hit = kept.get(key);
    if (hit && Date.now() - hit.at < cacheMs) return hit.lexicon;
    module ??= await loadNighantu();
    let list = (await terms(who)) ?? [];
    if (priors) list = withPriors(list, await priors(who));
    const lexicon = new module.Lexicon(list, units ? { units } : undefined);
    kept.delete(key);
    kept.set(key, { lexicon, at: Date.now() });
    while (kept.size > cacheSize) kept.delete(kept.keys().next().value);
    return lexicon;
  }

  return {
    async match(commit) {
      const view = commit?.ending ? commit : describe(commit);
      if (view.ending !== "phrase" || typeof view.text !== "string" || view.text.trim() === "") {
        return null;
      }
      const who = {
        dictationId: view.dictationId,
        tenant: view.tenant,
        onBehalfOf: view.onBehalfOf,
      };
      const lexicon = await lexiconFor(who);
      const proposals = lexicon.find(view.text, settings);
      if (proposals.length === 0) return null;
      return {
        dictationId: view.dictationId,
        seq: view.seq,
        part: view.part,
        phraseKey: phraseKey(view),
        text: view.text,
        fromUnvoiced: view.fromUnvoiced,
        traceparent: view.traceparent,
        proposals,
      };
    },
    /** Drops every kept lexicon, so the next match reads the terms again. */
    forget() {
      kept.clear();
    },
  };
}
