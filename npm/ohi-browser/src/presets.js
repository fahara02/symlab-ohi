// Ohi's presets: for each way of speaking, the hub profile it opens (presets/profiles/) and the
// cut policy the browser uses for it (shruti-browser `cutting`). A host may pass its own preset.

const dictation = Object.freeze({
  minPartMs: 1500,
  breathMs: 650,
  longPauseMs: 1000,
  softMaxMs: 6500,
  hardMaxMs: 8000,
  gapMs: 200,
  lookBackMs: 300,
});

const conversation = Object.freeze({
  minPartMs: 6000,
  breathMs: 700,
  longPauseMs: 1200,
  softMaxMs: 12000,
  hardMaxMs: 15000,
  gapMs: 200,
  lookBackMs: 300,
  // A room is quiet for long stretches: silence is merged into few unvoiced parts, never one
  // part every six seconds, and a voice starts its part 100 ms before it.
  voicedRule: "share",
  leadInMs: 100,
});

const holdToTalk = Object.freeze({
  minPartMs: 200,
  breathMs: 2000,
  longPauseMs: 3000,
  softMaxMs: 25000,
  hardMaxMs: 30000,
  gapMs: 400,
  lookBackMs: 0,
});

/**
 * The presets by name. `profile`: the hub profile; `cutting`: the cut policy; `role`: what
 * `open(target)` asks for when the host names no role.
 */
export const PRESETS = Object.freeze({
  dictation: Object.freeze({
    name: "dictation",
    profile: "dictation",
    role: "speaker",
    cutting: dictation,
  }),
  conversation: Object.freeze({
    name: "conversation",
    profile: "conversation",
    role: "speaker",
    cutting: conversation,
  }),
  "hold-to-talk": Object.freeze({
    name: "hold-to-talk",
    profile: "hold",
    role: "speaker",
    cutting: holdToTalk,
  }),
});

/** Older names still read. */
const ALIASES = { holdToTalk: "hold-to-talk", hold: "hold-to-talk" };

const ROLES = ["speaker", "editor", "viewer"];

/**
 * A preset from a name, or from the host's own `{ name?, profile?, role?, cutting }` (a bare cut
 * policy is read as `{ cutting }`). Throws a TypeError for an unknown name or a bad shape; the cut
 * policy itself is checked by shruti-browser at start.
 */
export function resolvePreset(preset = "dictation") {
  if (typeof preset === "string") {
    const found = PRESETS[preset] ?? PRESETS[ALIASES[preset]];
    if (!found)
      throw new TypeError(`preset: no preset named ${preset} (${Object.keys(PRESETS).join(", ")})`);
    return found;
  }
  if (preset === null || typeof preset !== "object")
    throw new TypeError("preset: a name or an object");
  const own = "cutting" in preset ? preset : { cutting: preset };
  if (own.cutting !== "engine" && (own.cutting === null || typeof own.cutting !== "object")) {
    throw new TypeError('preset.cutting: a cut policy or "engine"');
  }
  if (own.role !== undefined && !ROLES.includes(own.role))
    throw new TypeError(`preset.role: one of ${ROLES.join(", ")}`);
  if (own.profile !== undefined && typeof own.profile !== "string")
    throw new TypeError("preset.profile: a string");
  return Object.freeze({
    name: own.name ?? "custom",
    profile: own.profile ?? null,
    role: own.role ?? "speaker",
    cutting: own.cutting,
  });
}
