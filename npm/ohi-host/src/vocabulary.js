// Key terms for the vocabulary hook: the host's terms, ranked by the caller's priors and trimmed
// to what the hub takes. The hub keeps at most 200 words of 1 to 64 characters each, and Setu
// cuts each recogniser's list from the end to its own limit, so the order is the ranking: the
// terms that matter most come first.

/** The most words the hub takes from the vocabulary hook. */
export const VOCABULARY_MAX = 200;
/** The longest word the hub takes, in characters. */
export const WORD_CHARS_MAX = 64;

const fits = (text) =>
  typeof text === "string" &&
  text.trim().length > 0 &&
  [...text].length <= WORD_CHARS_MAX &&
  !/\p{Cc}/u.test(text);

const fold = (text) => text.normalize("NFC").trim().toLocaleLowerCase();

/** A prior as a whole number from 0 to 4294967295 (anything else is 0). */
export function priorOf(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Math.floor(n), 4294967295);
}

/**
 * Priors from several layers, later ones winning: `mergePriors(tenantPriors, personPriors)`.
 * Each layer is a Map or a plain object of term id (or text) to prior; null layers are skipped.
 */
export function mergePriors(...layers) {
  const merged = new Map();
  for (const layer of layers) {
    if (!layer) continue;
    const entries = layer instanceof Map ? layer.entries() : Object.entries(layer);
    for (const [key, value] of entries) merged.set(key, priorOf(value));
  }
  return merged;
}

const lookup = (priors, key) => {
  if (!priors || key === undefined) return undefined;
  return priors instanceof Map ? priors.get(key) : priors[key];
};

/**
 * Ranks terms for the hook. `terms`: strings, or `{ text, id?, prior?, aliases? }`. A term's
 * prior is `priors[id]`, else `priors[text]`, else its own `prior`, else 0. Highest prior first;
 * equal priors keep the host's order. Words that do not fit the hub are dropped, a word given
 * twice (case and Unicode form folded) is kept once, and the list is cut to `limit`.
 * With `aliases: true` a term's aliases follow it, as words of their own.
 */
export function rankTerms(terms, { limit = VOCABULARY_MAX, priors, aliases = false } = {}) {
  if (!Array.isArray(terms)) return [];
  const cap = Math.max(0, Math.min(Math.floor(limit), VOCABULARY_MAX));
  const ranked = terms
    .map((term, index) => {
      const one = typeof term === "string" ? { text: term } : (term ?? {});
      const prior =
        lookup(priors, one.id) ?? lookup(priors, one.text) ?? one.prior ?? 0;
      return { one, index, prior: priorOf(prior) };
    })
    .sort((a, b) => b.prior - a.prior || a.index - b.index);
  const seen = new Set();
  const words = [];
  for (const { one } of ranked) {
    const spellings = [one.text, ...(aliases && Array.isArray(one.aliases) ? one.aliases : [])];
    for (const text of spellings) {
      if (words.length >= cap) return words;
      if (!fits(text)) continue;
      const key = fold(text);
      if (seen.has(key)) continue;
      seen.add(key);
      words.push(text.trim());
    }
  }
  return words;
}
