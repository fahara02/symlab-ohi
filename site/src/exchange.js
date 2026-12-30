// The front page's simulated hub. Nothing here talks to a network or hears a sound: it is a small,
// clock-driven model of one call through Ohi, so the page can show what the real hub does with
// each of the five hooks plugged in or left out. The refusals and the waiting are the real hub's
// (docs/host.md); the timings, ids and digests are made up.
//
//   const exchange = new Exchange();
//   exchange.on((event) => render(event));
//   exchange.ring();
//   exchange.advance(16);           // move the clock; due steps run in order
//   exchange.wire("identify", true);

import { CORDS, SCRIPT, TERMS } from "./script.js";

/** How long each step takes, in milliseconds of the page's clock. */
export const TIMING = { step: 900, part: 2800, said: 1600, round: 900, sink: 650, restart: 1800 };

/** The places on the route, in the order a part passes them. */
export const ROUTE = ["mic", "shared", "hub", "router", "recognisers", "speakers"];

/** A script line as { speaker, segments }; a segment is { text } or { term, guess }. */
export function parseLine(source) {
  const bar = source.indexOf("|");
  const speaker = Number(source.slice(0, bar));
  const segments = [];
  const pattern = /\{([^|}]+)\|([^}]+)\}/g;
  let at = bar + 1;
  for (const match of source.matchAll(pattern)) {
    if (match.index > at) segments.push({ text: source.slice(at, match.index) });
    segments.push({ term: match[1], guess: match[2] });
    at = match.index + match[0].length;
  }
  if (at < source.length) segments.push({ text: source.slice(at) });
  return { speaker, segments };
}

/** What the recognisers heard: each segment as { text, term?, missed? }. */
export function heard(line, withVocabulary) {
  return line.segments.map((segment) => {
    if (segment.text !== undefined) return { text: segment.text };
    return withVocabulary
      ? { text: segment.term, term: true }
      : { text: segment.guess, missed: true };
  });
}

/** A made-up digest for the page: 64 hex digits, the same for the same name. */
export function fakeDigest(name) {
  let hash = 0x811c9dc5;
  let out = "";
  for (let round = 0; round < 8; round += 1) {
    for (const letter of `${name}#${round}`) {
      hash = Math.imul(hash ^ letter.charCodeAt(0), 0x01000193) >>> 0;
    }
    out += hash.toString(16).padStart(8, "0");
  }
  return out;
}

const range = (events) => {
  const first = events[0].seq;
  const last = events[events.length - 1].seq;
  return first === last ? `seq ${first}` : `seq ${first} to ${last}`;
};

/** One call through the simulated hub, and the host's side of it. */
export class Exchange {
  constructor({ script = SCRIPT, timing = TIMING } = {}) {
    this.lines = script.map(parseLine);
    this.timing = timing;
    this.wired = Object.fromEntries(CORDS.map((cord) => [cord, false]));
    this.listeners = new Set();
    this.now = 0;
    this.calls = 0;
    this.order = 0;
    this.through = false;
    this.clear();
  }

  /** Forgets the call: the hub's journal and spool, the host's ledger and archive. */
  clear() {
    this.phase = "idle";
    this.timers = [];
    this.journal = [];
    this.spool = [];
    this.ledger = [];
    this.archive = [];
    this.seq = 0;
    this.lastSeq = 0;
    this.waiting = null;
    this.vocabulary = false;
    this.crashArmed = false;
    this.down = false;
    this.told = { journal: -1, spool: -1 };
    this.dictationId = null;
  }

  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event) {
    for (const listener of this.listeners) listener(event);
  }

  tape(tone, text) {
    this.emit({ type: "tape", tone, text });
  }

  at(delay, step) {
    this.timers.push({ due: this.now + delay, step, order: (this.order += 1) });
  }

  /** Moves the clock on by `ms`, running every step that falls due, in order. */
  advance(ms) {
    const end = this.now + ms;
    for (;;) {
      let next = null;
      for (const timer of this.timers) {
        if (timer.due > end) continue;
        if (!next || timer.due < next.due || (timer.due === next.due && timer.order < next.order)) {
          next = timer;
        }
      }
      if (!next) break;
      this.timers.splice(this.timers.indexOf(next), 1);
      this.now = next.due;
      next.step();
    }
    this.now = end;
  }

  setPhase(phase) {
    this.phase = phase;
    this.emit({ type: "phase", phase });
  }

  /** A caller lifts the receiver: a new call, from a clean ledger. */
  ring() {
    this.clear();
    this.calls += 1;
    this.dictationId = `dct-${(0x4a10 + this.calls).toString(16)}`;
    this.setPhase("ringing");
    this.emit({ type: "reset" });
    this.tape("note", "A call comes in: two people, a meeting note, the conversation preset.");
    this.at(this.timing.step, () => this.hello());
    this.at(this.timing.round, () => this.commitRound());
    this.at(this.timing.sink, () => this.sinkRound());
  }

  /** Plugs a cord in or pulls it out. */
  wire(cord, on) {
    if (!CORDS.includes(cord) || this.wired[cord] === on) return;
    this.wired[cord] = on;
    this.emit({ type: "wired", cord, on });
    if (cord === "vocabulary" && ["open", "finishing"].includes(this.phase)) {
      this.vocabulary = on;
      this.tape(on ? "ok" : "note", on
        ? `vocabulary answers ${TERMS.length} terms; the recognisers have them from the next part.`
        : "The vocabulary is gone; from the next part the recognisers guess at names.");
    }
    if (!on && ["identify", "authorise"].includes(cord) && this.phase !== "idle") {
      this.tape("note", `Without ${cord}, the open dictation goes on; the next hello is refused.`);
    }
    if (on && this.waiting === cord) {
      this.waiting = null;
      this.setPhase("ringing");
      this.at(300, cord === "identify" ? () => this.hello() : () => this.authorise());
    }
  }

  /** Makes the binding crash after its next transaction, before it acks. */
  crash() {
    if (!this.wired.commit || this.down) return false;
    this.crashArmed = true;
    this.tape("note", "The binding will crash after its next transaction, before the ack.");
    return true;
  }

  block(cord, text) {
    this.waiting = cord;
    this.setPhase("blocked");
    this.emit({ type: "blocked", cord });
    this.tape("bad", text);
  }

  hello() {
    this.emit({ type: "route", at: ["mic", "shared", "hub"] });
    if (!this.wired.identify) {
      this.block("identify", "hello → identify: nobody answers. Refused, 401: the hub will "
        + "not guess who is speaking.");
      return;
    }
    this.tape("ok", "identify → desk-12, on behalf of person-4711, tenant north-office. "
      + "The ticket is spent.");
    this.at(this.timing.step, () => this.authorise());
  }

  authorise() {
    if (!this.wired.authorise) {
      this.block("authorise", "authorise { open: conversation } → no answer, so no: "
        + "{ allow: false, reason: \"hostError\" }.");
      return;
    }
    this.tape("ok", "authorise { open: conversation, role: speaker } → allow.");
    this.at(this.timing.step, () => this.open());
  }

  open() {
    this.setPhase("open");
    this.tape("ok", `admin.open → ${this.dictationId}. Every tab of the person shares it.`);
    this.vocabulary = this.wired.vocabulary;
    if (this.vocabulary) {
      this.tape("ok", `vocabulary → ${TERMS.join(", ")}.`);
    } else {
      this.tape("note", "No vocabulary hook. It is optional, so the hub goes on, and the "
        + "recognisers guess at names.");
    }
    this.at(this.timing.step, () => this.speak(0));
  }

  speak(index) {
    if (index >= this.lines.length) {
      this.finish();
      return;
    }
    const line = this.lines[index];
    const said = heard(line, this.vocabulary);
    const part = index + 1;
    this.emit({ type: "speaking", part, speaker: line.speaker, said });
    ROUTE.forEach((place, step) => {
      this.at((this.timing.said * step) / ROUTE.length, () =>
        this.emit({ type: "route", at: [place] }));
    });
    this.at(this.timing.said, () => this.committed(part, line.speaker, said));
    this.at(this.timing.part, () => this.speak(index + 1));
  }

  committed(part, speaker, said) {
    this.seq += 1;
    const sha256 = fakeDigest(`${this.dictationId}/${part}`);
    const event = { seq: this.seq, kind: "phrase", part, speaker, said, sha256 };
    this.journal.push(event);
    this.spool.push({ part, sha256 });
    this.emit({ type: "committed", event, journal: this.journal.length, spool: this.spool.length });
  }

  finish() {
    this.seq += 1;
    this.journal.push({ seq: this.seq, kind: "finished" });
    this.setPhase("finishing");
    this.emit({ type: "committed", event: this.journal[this.journal.length - 1],
      journal: this.journal.length, spool: this.spool.length });
    this.tape("note", `The speakers hang up. ${this.dictationId} is finished.`);
  }

  commitRound() {
    if (this.phase === "idle") return;
    this.at(this.timing.round, () => this.commitRound());
    if (this.journal.length === 0) return this.maybeDone();
    if (!this.wired.commit || this.down) {
      if (this.told.journal !== this.journal.length) {
        this.told.journal = this.journal.length;
        this.tape("wait", `${this.journal.length} committed event${this.journal.length === 1
          ? "" : "s"} held in the hub's journal. Nothing is acked until a committer stores them.`);
      }
      return undefined;
    }
    this.told.journal = -1;
    const again = this.journal.filter((event) => event.seq <= this.lastSeq);
    const fresh = this.journal.filter((event) => event.seq > this.lastSeq);
    if (again.length > 0) {
      this.tape("ok", `${range(again)} given again; lastSeq is ${this.lastSeq}, so skipped. `
        + "Stored once.");
      this.emit({ type: "skipped", events: again });
    }
    if (fresh.length > 0) {
      for (const event of fresh) this.ledger.push(event);
      this.lastSeq = fresh[fresh.length - 1].seq;
      this.emit({ type: "stored", events: fresh, lastSeq: this.lastSeq });
      this.tape("ok", `committer: ${range(fresh)} stored with lastSeq in one transaction.`);
    }
    if (this.crashArmed) {
      this.crashArmed = false;
      this.down = true;
      this.emit({ type: "crash" });
      this.tape("bad", "The binding crashes before the ack. The hub still holds "
        + `${range(this.journal)}.`);
      this.at(this.timing.restart, () => {
        this.down = false;
        this.emit({ type: "restart" });
        this.tape("note", "The binding is back; its committer pulls again.");
      });
      return undefined;
    }
    this.emit({ type: "acked", seq: this.journal[this.journal.length - 1].seq });
    this.journal = [];
    this.checkThrough();
    return this.maybeDone();
  }

  sinkRound() {
    if (this.phase === "idle") return;
    this.at(this.timing.sink, () => this.sinkRound());
    if (this.spool.length === 0) return;
    if (!this.wired.archive) {
      if (this.told.spool !== this.spool.length) {
        this.told.spool = this.spool.length;
        this.tape("wait", `${this.spool.length} part${this.spool.length === 1 ? "" : "s"} of sound`
          + " held in the hub's spool. It posts again later, until its hold ends.");
      }
      return;
    }
    this.told.spool = -1;
    const kept = this.spool.shift();
    this.archive.push(kept);
    this.emit({ type: "kept", part: kept, spool: this.spool.length });
    this.tape("ok", `sink: part ${kept.part}, both digests checked, kept by Smriti, then 204.`);
    this.checkThrough();
  }

  checkThrough() {
    if (this.through || !CORDS.every((cord) => this.wired[cord])) return;
    const stored = new Set(this.ledger.map((event) => event.part));
    if (this.archive.some((kept) => stored.has(kept.part))) {
      this.through = true;
      this.emit({ type: "through" });
    }
  }

  maybeDone() {
    if (this.phase !== "finishing" || this.journal.length > 0 || this.spool.length > 0) return;
    this.setPhase("done");
    const phrases = this.ledger.filter((event) => event.kind === "phrase").length;
    this.tape("ok", `All said, all kept: ${phrases} phrases stored once, ${this.archive.length} `
      + "parts archived, nothing lost.");
    this.emit({ type: "done", phrases, parts: this.archive.length });
  }
}
