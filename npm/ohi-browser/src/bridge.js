// Ohi's options in, shruti-browser's options out: the preset's cut policy, the device journal,
// and the settings that depend on the hub's release, set in one place by `hub`.

import { resolvePreset } from "./presets.js";

/**
 * What a hub of each release understands from the browser package.
 * - "1.1": Shruti's hub 1.1.0-rc.9 or later (1.1.1 is the release): handovers between devices,
 *   the reason of a capture segment, a discard's range and why, parts lost on the device, and
 *   Nadi (trace context and the device's stats).
 * - "1.0": any older hub (1.0.x and the 1.1 release candidates before rc.9): each of these is
 *   off, as such a hub refuses them (`handsOver`, `segment`, a discard's `partStart`/`length`/
 *   `why`, `lostOnDevice`, `stats`, `traceparent`) and ends the session.
 */
export const HUBS = Object.freeze({
  1.1: Object.freeze({
    handOver: true,
    segmentMarks: true,
    discardRanges: true,
    reportLost: true,
    nadi: true,
  }),
  "1.0": Object.freeze({
    handOver: false,
    segmentMarks: false,
    discardRanges: false,
    reportLost: false,
    nadi: false,
  }),
});

/** The journal's defaults: what the device may keep while the hub does not have it yet. */
export const JOURNAL_DEFAULTS = Object.freeze({ bytesMax: null, ageMaxMs: null });

const flag = (value, name) => {
  if (value !== undefined && typeof value !== "boolean")
    throw new TypeError(`${name}: true or false`);
  return value;
};

/** The hub's release settings, with the host's own overrides checked against them. */
export function hubSettings(hub = "1.1", overrides = {}) {
  const base = HUBS[hub];
  if (!base) throw new TypeError(`hub: "1.1" or "1.0", not ${JSON.stringify(hub)}`);
  const out = { ...base };
  for (const name of ["handOver", "segmentMarks", "discardRanges", "reportLost"]) {
    const value = flag(overrides[name], name);
    if (value === undefined) continue;
    if (value && !base[name])
      throw new TypeError(`${name}: a hub of ${hub} refuses it; leave it off`);
    out[name] = value;
  }
  return out;
}

/** Nadi's switches, both off unless asked; a hub of 1.0 refuses either. */
export function nadiSettings(nadi, hub = "1.1") {
  if (nadi === undefined) return { traceparent: false, stats: false };
  if (nadi === null || typeof nadi !== "object")
    throw new TypeError("nadi: { traceparent?, stats? }");
  const traceparent = flag(nadi.traceparent, "nadi.traceparent") === true;
  const stats = flag(nadi.stats, "nadi.stats") === true;
  if ((traceparent || stats) && !HUBS[hub].nadi)
    throw new TypeError(`nadi: a hub of ${hub} refuses it; leave it off`);
  return { traceparent, stats };
}

/** The device journal, or false. `person`: `{ id, key? }`; without one nothing is kept. */
export function journalOptions(person, journal = {}, reportLost = true) {
  if (journal === false || person == null) return false;
  if (typeof person.id !== "string" || person.id === "")
    throw new TypeError("person.id: the signed-in person's id");
  if (person.key !== undefined && typeof person.key !== "function") {
    throw new TypeError("person.key: a function giving the CryptoKey of an older version's rows");
  }
  const out = {
    owner: person.id,
    bytesMax: journal.bytesMax ?? JOURNAL_DEFAULTS.bytesMax,
    ageMaxMs: journal.ageMaxMs ?? JOURNAL_DEFAULTS.ageMaxMs,
    reportLost: journal.reportLost ?? reportLost,
  };
  if (out.reportLost && !reportLost)
    throw new TypeError("journal.reportLost: the hub refuses it; leave it off");
  if (person.key) out.key = person.key;
  if (journal.name !== undefined) out.name = journal.name;
  return out;
}

/** Checks the host's functions; throws a TypeError naming the first one missing. */
function checkFunctions(options) {
  if (options === null || typeof options !== "object")
    throw new TypeError("createOhi: options are required");
  if (typeof options.hubUrl !== "string" || options.hubUrl === "")
    throw new TypeError("hubUrl: the Ohi server's address");
  if (typeof options.ticket !== "function")
    throw new TypeError("ticket(dictationId?): a fresh ticket from your server");
  if (typeof options.dictationFor !== "function")
    throw new TypeError("dictationFor(target): required");
  const hooks = ["onDropped", "onStorage", "onJournal", "replacementFor", "startCapture"];
  for (const name of hooks) {
    if (options[name] !== undefined && typeof options[name] !== "function")
      throw new TypeError(`${name}: a function`);
  }
  if (options.terms !== undefined) checkTerms(options.terms);
}

/** Nighantu's hook: `{ lexicon, settings? }`, where lexicon has `find(text, settings)`. */
function checkTerms(terms) {
  const lexicon = terms?.lexicon;
  if (!lexicon || (typeof lexicon !== "function" && typeof lexicon.find !== "function")) {
    throw new TypeError("terms.lexicon: a Nighantu Lexicon, or (target) => Lexicon");
  }
}

/**
 * Plans a createOhi call: `{ preset, hub, browser }`, where `browser` is shruti-browser's options
 * without the hooks Ohi adds itself (getToken, onGone, onJournal, onStorage, onDropped). Throws a
 * TypeError for a bad option, before anything starts.
 */
export function plan(options) {
  checkFunctions(options);
  const hub = options.hub ?? "1.1";
  const settings = hubSettings(hub, options);
  const preset = resolvePreset(options.preset);
  const journal = journalOptions(options.person, options.journal ?? {}, settings.reportLost);
  const browser = {
    url: options.hubUrl,
    cutting: preset.cutting,
    journal,
    nadi: nadiSettings(options.nadi, hub),
    handOver: settings.handOver,
    segmentMarks: settings.segmentMarks,
    discardRanges: settings.discardRanges,
  };
  for (const name of [
    "transport",
    "workerUrl",
    "quota",
    "speakerSilentMs",
    "shedPreviewsAtBuffers",
  ]) {
    if (options[name] !== undefined) browser[name] = options[name];
  }
  return { preset, hub, settings, browser };
}
