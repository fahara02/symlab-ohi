// What a pull gives, read: each item is a committed event of a dictation (with `seq`) or a
// report (`kind` at the top: lost, soundNotForwarded, lostOnDevice, deviceStats, alert, and any
// kind added later). An event is read into one typed view of how its part ended, with the marks
// added since Shruti 1.1.0-rc.5: discard ranges, notHeard `unvoiced`, `segment`, `missing` with
// its range, the phrase's sound identity. Kinds this version does not know pass through as they
// came; nothing here throws on them.

/** Reports the hub gives in a pull, each once. */
export const REPORT_KINDS = Object.freeze([
  "lost",
  "soundNotForwarded",
  "lostOnDevice",
  "deviceStats",
  "alert",
]);

/** How a part can end: every part of a dictation ends as exactly one of these. */
export const PART_ENDINGS = Object.freeze(["phrase", "notHeard", "discarded", "missing"]);

const whole = (n) => Number.isSafeInteger(n) && n >= 0;

/**
 * Sorts a pulled item: `"event"` (a dictation's committed event: `dictationId`, whole `seq`
 * from 1, and an `event` object), `"report"` (a `kind` at the top), or `"malformed"`.
 */
export function classify(item) {
  if (item === null || typeof item !== "object") return "malformed";
  if (typeof item.kind === "string" && item.kind !== "") return "report";
  const event = item.event;
  const fine =
    typeof item.dictationId === "string" &&
    item.dictationId !== "" &&
    Number.isSafeInteger(item.seq) &&
    item.seq >= 1 &&
    event !== null &&
    typeof event === "object";
  return fine ? "event" : "malformed";
}

/**
 * A committed event, read: `{ dictationId, seq, kind, tenant, onBehalfOf, traceparent, part,
 * last, ending, start, length, from, to, why, reason, unvoiced, fromUnvoiced, segment,
 * soundSha256, rehomedFrom, label, saidAtMs, text, known }`. Fields an event does not carry are
 * null (`unvoiced` and `fromUnvoiced` false). `known` is false for an event kind this version
 * does not read; it is still a commit to store.
 */
export function describe(commit) {
  const event = commit.event ?? {};
  const view = {
    dictationId: commit.dictationId,
    seq: commit.seq,
    kind: typeof event.kind === "string" ? event.kind : null,
    tenant: commit.tenant ?? null,
    onBehalfOf: commit.onBehalfOf ?? null,
    traceparent: commit.traceparent ?? null,
    part: null,
    last: null,
    ending: null,
    start: null,
    length: null,
    from: null,
    to: null,
    why: null,
    reason: null,
    unvoiced: false,
    fromUnvoiced: false,
    segment: null,
    soundSha256: null,
    rehomedFrom: null,
    label: null,
    saidAtMs: null,
    text: null,
    known: true,
  };
  const read = READERS[view.kind];
  if (read) read(view, event);
  else view.known = KNOWN.has(view.kind);
  return view;
}

const pick = (value) => (value === undefined ? null : value);

const READERS = {
  phrase(view, { phrase = {} }) {
    Object.assign(view, {
      ending: "phrase",
      part: pick(phrase.part),
      start: pick(phrase.start),
      length: pick(phrase.length),
      text: pick(phrase.text),
      fromUnvoiced: phrase.fromUnvoiced === true,
      segment: pick(phrase.segment),
      soundSha256: pick(phrase.soundSha256),
      rehomedFrom: pick(phrase.rehomedFrom),
      label: pick(phrase.label),
      saidAtMs: pick(phrase.saidAtMs),
    });
  },
  notHeard(view, { notHeard = {} }) {
    Object.assign(view, {
      ending: "notHeard",
      part: pick(notHeard.part),
      start: pick(notHeard.start),
      length: pick(notHeard.length),
      reason: pick(notHeard.reason),
      unvoiced: notHeard.reason === "unvoiced",
      segment: pick(notHeard.segment),
    });
  },
  discarded(view, event) {
    Object.assign(view, {
      ending: "discarded",
      part: pick(event.part),
      start: pick(event.partStart),
      length: pick(event.length),
      why: pick(event.why),
      segment: pick(event.segment),
    });
  },
  missing(view, { missing = {} }) {
    Object.assign(view, {
      ending: "missing",
      part: pick(missing.part),
      last: pick(missing.last),
      from: pick(missing.from),
      to: pick(missing.to),
    });
  },
  lateText(view, event) {
    Object.assign(view, { part: pick(event.part), text: pick(event.text) });
  },
};

/** Event kinds read as they are, without a part ending. */
const KNOWN = new Set([
  "started",
  "rebuilt",
  "languageSet",
  "focusSet",
  "paused",
  "unpaused",
  "undone",
  "edited",
  "placed",
  "asked",
  "answered",
  "stopping",
  "leftNotPlaced",
  "spoken",
  "corrected",
  "notCarriedOut",
  "placeAsked",
  "fieldAdded",
  "finished",
]);

/**
 * The key a phrase is stored once by: its origin when it was re-homed (`rehomedFrom`), else its
 * own dictation and part. Null for an event that is not a phrase.
 */
export function phraseKey(view) {
  if (view.ending !== "phrase" || !whole(view.part)) return null;
  const origin = view.rehomedFrom;
  if (origin && typeof origin.dictationId === "string" && whole(origin.part)) {
    return `${origin.dictationId}/${origin.part}`;
  }
  return `${view.dictationId}/${view.part}`;
}

/**
 * Checks a dictation's sample accounting (host-api, "Every sample accounted for"): every part
 * ends once, and the ranges, in part order, follow one another with no gap and no overlap.
 * `views`: the described events of one dictation, any order. Resolves to `{ parts, samples,
 * problems }`; each problem is `{ kind: "twice" | "gap" | "overlap" | "partHole", part, ... }`.
 * A `missing` run whose end is not known yet (`to` null) is open, not a problem.
 */
export function accountSamples(views) {
  const byPart = new Map();
  const problems = [];
  for (const view of views) {
    if (!view.ending || !whole(view.part)) continue;
    const last = view.ending === "missing" && whole(view.last) ? view.last : view.part;
    const start = view.ending === "missing" ? view.from : view.start;
    const end = view.ending === "missing" ? view.to : add(view.start, view.length);
    for (let p = view.part; p <= last; p++) {
      if (byPart.has(p)) problems.push({ kind: "twice", part: p });
    }
    byPart.set(view.part, { part: view.part, last, start, end, ending: view.ending });
  }
  const runs = [...byPart.values()].sort((a, b) => a.part - b.part);
  let samples = 0;
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    if (whole(run.start) && whole(run.end)) samples += run.end - run.start;
    const next = runs[i + 1];
    if (!next) break;
    if (next.part !== run.last + 1) problems.push({ kind: "partHole", part: run.last + 1 });
    else if (!whole(run.end) || !whole(next.start)) continue;
    else if (next.start > run.end) {
      problems.push({ kind: "gap", part: next.part, from: run.end, to: next.start });
    } else if (next.start < run.end && !coversDiscard(run, next)) {
      problems.push({ kind: "overlap", part: next.part, from: next.start, to: run.end });
    }
  }
  const parts = runs.length === 0 ? 0 : runs.at(-1).last + 1;
  return { parts, samples, problems };
}

// A missing run's `from` is where the last phrase or notHeard before it ended, so a discarded
// part just before a gap lies inside the run's range: that is not an overlap.
const coversDiscard = (run, next) => run.ending === "discarded" && next.ending === "missing";

const add = (a, b) => (whole(a) && whole(b) ? a + b : null);
