// The hub's messages for one dictation, sorted into what a page shows: live words, phrases,
// discards, parts not heard or missing, the reason a capture segment ended, and readiness.

/** The text of live words: what is settled, then what may still move. */
export function liveText(live) {
  return [live?.settled, live?.moving].filter((t) => typeof t === "string" && t !== "").join(" ");
}

/** The segment mark of a part's event, as `{ part, after, why?, samples?, sampleRate?, on }`. */
function segmentOf(part, segment, on) {
  if (!segment || typeof segment.after !== "string") return null;
  return { part, on, ...segment };
}

/**
 * Sorts one hub message. `emit(kind, value)` hears:
 * - "liveWords" `{ part, settled, moving, text }`;
 * - "phrase" the phrase, its marks (`label`, `saidAtMs`, `segment`, `fromUnvoiced` …), `seq`;
 * - "discard" `{ seq, part, partStart?, length?, why?, segment? }`;
 * - "notHeard" `{ seq, part, start, length, reason, segment? }`;
 * - "missing" `{ seq, part, last, from, to }`;
 * - "segment" `{ part, after, why?, samples?, sampleRate?, on }` for the first part of a segment;
 * - "readiness" the hub's readiness;
 * - "handingOver" `{ waitMs }`, "goAway" `{ retryAfterMs }`, "refusal" the refusal.
 * Returns the kind it emitted first, or null for a message it does not sort.
 */
export function sortMessage(message, emit) {
  switch (message?.kind) {
    case "live": {
      const live = message.live ?? {};
      emit("liveWords", {
        part: live.part,
        settled: live.settled ?? "",
        moving: live.moving ?? "",
        text: liveText(live),
      });
      return "liveWords";
    }
    case "event":
      return sortEvent(message.event, emit);
    case "readiness":
      emit("readiness", message.readiness);
      return "readiness";
    case "handingOver":
      emit("handingOver", { waitMs: message.waitMs });
      return "handingOver";
    case "goAway":
      emit("goAway", { retryAfterMs: message.retryAfterMs });
      return "goAway";
    case "refusal":
      emit("refusal", message.refusal ?? {});
      return "refusal";
    default:
      return null;
  }
}

function sortEvent(event, emit) {
  if (!event) return null;
  if (event.kind === "phrase" && event.phrase) {
    const phrase = { seq: event.seq, ...event.phrase };
    emit("phrase", phrase);
    const segment = segmentOf(phrase.part, phrase.segment, "phrase");
    if (segment) emit("segment", segment);
    return "phrase";
  }
  if (event.kind === "discarded") {
    const { seq, part, partStart, length, why, segment } = event;
    emit("discard", { seq, part, partStart, length, why, segment });
    const mark = segmentOf(part, segment, "discard");
    if (mark) emit("segment", mark);
    return "discard";
  }
  if (event.kind === "notHeard" && event.notHeard) {
    const notHeard = { seq: event.seq, ...event.notHeard };
    emit("notHeard", notHeard);
    const mark = segmentOf(notHeard.part, notHeard.segment, "notHeard");
    if (mark) emit("segment", mark);
    return "notHeard";
  }
  if (event.kind === "missing" && event.missing) {
    emit("missing", { seq: event.seq, ...event.missing });
    return "missing";
  }
  return null;
}

/**
 * Nighantu's proposals for a phrase: `{ part, seq, text, proposals }`, or null when there are
 * none (or the lexicon throws: a proposal is a help, never a reason to fail).
 */
export function proposeTerms(lexicon, phrase, settings) {
  if (!lexicon || typeof phrase?.text !== "string" || phrase.text === "") return null;
  let proposals;
  try {
    proposals = lexicon.find(phrase.text, settings);
  } catch {
    return null;
  }
  if (!Array.isArray(proposals) || proposals.length === 0) return null;
  return { part: phrase.part, seq: phrase.seq, text: phrase.text, proposals };
}
