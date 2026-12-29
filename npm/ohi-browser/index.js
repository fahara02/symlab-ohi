// @fhr-den/ohi-browser: Ohi's browser entry. One call sets up shruti-browser (one dictation per
// target shared by every tab, sound kept sealed on the device), and `open(target)` asks the host's
// own server for the target's dictation and attaches to it. Headless: states come with plain
// messages from a table the host may replace; nothing is styled.

import { openShrutiBrowser, micReadiness, decodeToPcm16 } from "@fhr-den/symlab-shruti-browser";

export { micReadiness, decodeToPcm16 };

/** Cut policies by preset name; a host may pass its own policy instead. */
export const PRESETS = {
  dictation: { minPartMs: 1500, breathMs: 650, longPauseMs: 1000, softMaxMs: 6500, hardMaxMs: 8000, gapMs: 200, lookBackMs: 300 },
  conversation: { minPartMs: 6000, breathMs: 700, longPauseMs: 1200, softMaxMs: 12000, hardMaxMs: 15000, gapMs: 200, lookBackMs: 300 },
  holdToTalk: { minPartMs: 200, breathMs: 2000, longPauseMs: 3000, softMaxMs: 25000, hardMaxMs: 30000, gapMs: 400, lookBackMs: 0 },
};

/** The plain message of each state, in English; replace any of them with `messages`. */
export const MESSAGES = {
  connecting: "Connecting…",
  speaking: "Listening",
  editing: "Ready",
  viewing: "Viewing",
  paused: "Paused",
  speakerElsewhere: "Listening in another tab",
  micElsewhere: "The microphone is in use in another dictation",
  micFailed: "The microphone can't be used here",
  speakerGone: "The tab that was listening closed. Use it here to go on",
  replaced: "Listening moved to another tab or device",
  offline: "Offline: what you say is kept on this device and sent when the connection is back",
  ended: "Ended",
};

/** A state's message: `{ text, state }`; `quietMs`: how long nothing was heard while listening. */
export function describe(state, messages = MESSAGES, now = Date.now()) {
  const text = messages[state.kind] ?? MESSAGES[state.kind] ?? state.kind;
  if (state.kind === "speaking" && state.heardAtMs != null) return { text, state, quietMs: Math.max(0, now - state.heardAtMs) };
  return { text, state };
}

/**
 * Sets Ohi up in this tab.
 * - hubUrl: the Ohi server, behind your gateway.
 * - ticket(dictationId?) → { token, expiresInMs }: a fresh single-use ticket from your server.
 * - dictationFor(target) → dictationId: your server opens (or finds) the target's dictation.
 * - person: { id, key: () => CryptoKey }: the signed-in person, whose key seals the device journal.
 * - preset: a name in PRESETS, or a cut policy.
 */
export async function createOhi({ hubUrl, ticket, dictationFor, person, preset = "dictation", messages, journal = {}, onDropped, onStorage, workerUrl }) {
  if (typeof dictationFor !== "function") throw new TypeError("dictationFor(target) is required");
  const cutting = typeof preset === "string" ? PRESETS[preset] : preset;
  if (!cutting) throw new TypeError(`no preset named ${preset}`);
  const shruti = await openShrutiBrowser({
    url: hubUrl,
    getToken: ticket,
    cutting,
    workerUrl,
    onDropped,
    onStorage,
    journal: person ? { owner: person.id, key: person.key, bytesMax: journal.bytesMax ?? 200_000_000, ageMaxMs: journal.ageMaxMs ?? 7 * 86_400_000 } : false,
    onGone: async (old) => dictationFor({ replaces: old }),
  });
  const table = { ...MESSAGES, ...messages };
  return {
    /** Attaches to the target's dictation as `role` (speaker by default); resolves with its handle. */
    async open(target, role = "speaker") {
      const dictationId = await dictationFor(target);
      const handle = await shruti.attach(dictationId, role);
      return Object.assign(handle, {
        describe: () => describe(handle.state(), table),
      });
    },
    dictations: () => shruti.dictations(),
    onDictations: (listener) => shruti.onDictations(listener),
    stats: () => shruti.stats(),
    signOut: (personId) => shruti.purgeOwner(personId),
    close: () => shruti.close(),
  };
}
