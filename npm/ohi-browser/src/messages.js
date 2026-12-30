// Plain messages for every state a person may need to see, in English. Headless: each comes as
// `{ key, text, tone }`, and a host replaces any text by its key (`messages`). `{name}` in a text
// is filled from the state; `{s}` is "s" unless the count `{n}` is 1.

/** Every message by key. */
export const MESSAGES = Object.freeze({
  // What this tab is in the dictation (shruti-browser's tab states).
  connecting: "Connecting…",
  speaking: "Listening",
  micLost: "The microphone went away ({why}). Listening goes on when it is back",
  paused: "Paused",
  editing: "Ready",
  viewing: "Viewing",
  speakerElsewhere: "Listening in another tab",
  micElsewhere: "The microphone is in use in another dictation",
  micFailed: "The microphone can't be used here",
  speakerGone: "The tab that was listening closed. Use it here to go on",
  replaced: "Listening moved to another tab or device",
  handingOver: "Sending the rest of the sound before listening moves to the other device",
  quotaFull: "This device is out of room for sound: paused, nothing is lost",
  offline: "Offline: what you say is kept on this device and sent when the connection is back",
  draining: "The server is restarting: back in a moment, nothing is lost",
  ended: "Ended",
  endedRevoked: "Ended: access was withdrawn",
  endedGone: "Ended: the dictation expired",
  endedRefused: "Ended: not allowed",
  endedJournalFailed: "Ended: this device could not keep the sound",
  endedSoundStopped: "Stopped: the recording could not go on without losing sound",
  // Notices: beside the state, until they clear.
  processingForced: "The browser turned on {which}, which this recording keeps off",
  quotaLow: "This device is low on room for sound: finish soon",
  keyLost: "Sound of {parts} part{s} kept on this device can no longer be opened",
  evicted: "The browser cleared sound kept on this device",
  ephemeralStorage: "This window keeps nothing once it closes",
  notPersisted: "The browser may clear sound kept on this device when space runs short",
  storageLow: "This device's storage is nearly full",
  writeFailed: "This device could not keep sound",
  dropped: "Sound of {parts} part{s} was dropped from this device ({reason})",
  missing: "{n} part{s} never arrived",
  notHeard: "{n} part{s} could not be heard",
  beingHeard: "{n} part{s} being heard",
  awaited: "Waiting for {n} part{s}",
  ready: "Everything said is heard",
  // Refusals of a call (ShrutiBrowserError codes).
  NO_WORKER: "This browser can't run the recorder",
  NO_LOCKS: "This browser can't keep one recorder per device",
  INVALID_OPTIONS: "The recorder is set up wrongly",
  notSpeaker: "Only the one speaking can do that",
  wrongOwner: "This sound belongs to another person on this device",
  journalFailed: "This device could not keep the sound",
  unsentKept: "Some sound is not sent yet: stay signed in until it is, or discard it",
  error: "Something went wrong",
});

/** How much each message asks of the person. */
const TONES = {
  connecting: "info",
  speaking: "ok",
  paused: "info",
  editing: "ok",
  viewing: "ok",
  speakerElsewhere: "info",
  replaced: "info",
  handingOver: "info",
  offline: "warn",
  draining: "info",
  ended: "info",
  quotaLow: "warn",
  evicted: "warn",
  ephemeralStorage: "info",
  notPersisted: "info",
  storageLow: "warn",
  processingForced: "warn",
  micLost: "warn",
  speakerGone: "warn",
  micElsewhere: "warn",
  beingHeard: "info",
  awaited: "info",
  ready: "ok",
};

/** The tone of a key: ok, info, warn or error (unknown keys are errors). */
export function toneOf(key) {
  return TONES[key] ?? "error";
}

/** A text with `{name}` filled from `params`; `{s}` is "s" unless `params.n` is 1. */
export function fill(text, params = {}) {
  const count = params.n ?? params.parts;
  return text.replace(/\{(\w+)\}/g, (whole, name) => {
    if (name === "s" && !("s" in params)) return count === 1 ? "" : "s";
    const value = params[name];
    return value === undefined || value === null ? whole : String(value);
  });
}

/** One message: `{ key, text, tone, params }`. */
export function message(key, params = {}, messages = MESSAGES) {
  const text = messages?.[key] ?? MESSAGES[key] ?? key;
  return { key, text: fill(text, params), tone: toneOf(key), params };
}

const ENDED = {
  revoked: "endedRevoked",
  gone: "endedGone",
  refused: "endedRefused",
  journalFailed: "endedJournalFailed",
  soundStopped: "endedSoundStopped",
};

/** Names of voice processing, for `processingForced`. */
const PROCESSING = {
  echoCancellation: "echo cancellation",
  noiseSuppression: "noise suppression",
  autoGainControl: "automatic gain",
};

/** A list in words: "a", "a and b", "a, b and c". */
function words(list) {
  if (list.length <= 1) return list.join("");
  return `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

/** The message key of a tab state and the values its text uses. */
export function stateKey(state, overlay = {}) {
  const kind = state?.kind ?? "connecting";
  if (overlay.handingOver && (kind === "speaking" || kind === "connecting" || kind === "paused")) {
    return ["handingOver", {}];
  }
  if (overlay.draining && (kind === "connecting" || kind === "offline")) {
    return ["draining", { retryAfterMs: overlay.draining.retryAfterMs }];
  }
  if (kind === "speaking" && state.micLost) return ["micLost", { why: state.micLost }];
  if (kind === "ended") {
    return [ENDED[state.reason] ?? "ended", { reason: state.reason, detail: state.detail }];
  }
  if (kind === "offline") return ["offline", { keptParts: state.keptParts }];
  if (kind === "micFailed") return ["micFailed", { code: state.code }];
  return [kind, {}];
}

/**
 * A tab state's message: `{ key, text, tone, state }`. `overlay`: what the page knows that the
 * state does not show yet: `handingOver` and `draining` (from the hub's messages), and `heardAt`,
 * when the page last saw a voice heard (its own clock, as `now`); while listening, `quietMs` is
 * how long it has been since.
 */
export function describe(state, messages = MESSAGES, now = Date.now(), overlay = {}) {
  const [key, params] = stateKey(state, overlay);
  const out = { ...message(key, params, messages), state };
  if (state?.kind === "speaking" && overlay.heardAt != null) {
    out.quietMs = Math.max(0, now - overlay.heardAt);
  }
  return out;
}

/** The notice of a speaking state's forced processing, or null. */
export function processingNotice(state, messages = MESSAGES) {
  const forced = state?.kind === "speaking" ? state.processingForced : null;
  if (!forced?.length) return null;
  return message(
    "processingForced",
    { which: words(forced.map((p) => PROCESSING[p] ?? p)), forced },
    messages,
  );
}

/** Parts in runs `{ first, last }`, both included. */
export function partsIn(runs = []) {
  let n = 0;
  for (const run of runs) n += Math.max(0, run.last - run.first + 1);
  return n;
}

/**
 * The hub's readiness, counted and in words: `{ ready, broken, missing, notHeard, beingHeard,
 * awaited, notices, readiness }`. The counts are parts; nothing is worked out but the counting.
 */
export function describeReadiness(readiness, messages = MESSAGES) {
  if (!readiness) return null;
  const missing = partsIn(readiness.missing);
  const notHeard = readiness.notHeard?.length ?? 0;
  const beingHeard = readiness.beingHeard?.length ?? 0;
  const awaited = readiness.awaited ? partsIn([readiness.awaited]) : 0;
  const notices = [];
  if (missing > 0) notices.push(message("missing", { n: missing }, messages));
  if (notHeard > 0) notices.push(message("notHeard", { n: notHeard }, messages));
  if (beingHeard > 0) notices.push(message("beingHeard", { n: beingHeard }, messages));
  if (awaited > 0) notices.push(message("awaited", { n: awaited }, messages));
  if (readiness.ready) notices.push(message("ready", {}, messages));
  return {
    ready: readiness.ready === true,
    broken: readiness.broken === true,
    missing,
    notHeard,
    beingHeard,
    awaited,
    notices,
    readiness,
  };
}

/** A refusal's message, by its code (`ShrutiBrowserError.code`); others are `error`. */
export function describeError(error, messages = MESSAGES) {
  const key = typeof error?.code === "string" && error.code in MESSAGES ? error.code : "error";
  return { ...message(key, { detail: error?.detail }, messages), error };
}
