// One dictation as the page sees it through Ohi: shruti-browser's handle, its state in plain
// words with the notices beside it, and the hub's messages sorted into events.

import { describe, describeReadiness, processingNotice } from "./messages.js";
import { proposeTerms, sortMessage } from "./events.js";

const EVENTS = [
  "status",
  "liveWords",
  "phrase",
  "discard",
  "notHeard",
  "missing",
  "segment",
  "readiness",
  "termProposals",
  "captureHint",
];

/** States in which a handover or a drain the hub announced is still under way. */
const HANDING = new Set(["speaking", "connecting", "paused"]);
const SETTLED = new Set(["speaking", "editing", "viewing", "paused"]);

export class OhiDictation {
  /**
   * `handle`: shruti-browser's DictationHandle. `context`: `{ target, messages, notices,
   * lexicon, termSettings, now, timers }`; `notices` is the device's (Ohi's own list).
   */
  constructor(handle, context) {
    this.handle = handle;
    this.target = context.target;
    this.messages = context.messages;
    this.device = context.notices;
    this.lexicon = context.lexicon ?? null;
    this.termSettings = context.termSettings;
    this.now = context.now ?? Date.now;
    this.timers = context.timers ?? { set: setTimeout, clear: clearTimeout };
    this.listeners = Object.fromEntries(EVENTS.map((kind) => [kind, new Set()]));
    this.overlay = { handingOver: null, draining: null, heardAt: null };
    this.lastReadiness = null;
    this.offs = [
      handle.onState((state) => this.fromState(state)),
      handle.onMessage((message) => this.fromMessage(message)),
      handle.onLevel?.((_level, voiced) => {
        if (voiced) this.overlay.heardAt = this.now();
      }) ?? (() => {}),
      handle.onCaptureMark?.((mark) => {
        if (mark?.type === "hint") this.emit("captureHint", mark);
      }) ?? (() => {}),
      this.device?.onChange(() => this.emit("status", this.describe())) ?? (() => {}),
    ];
  }

  get dictationId() {
    return this.handle.dictationId;
  }

  get role() {
    return this.handle.role;
  }

  state() {
    return this.handle.state();
  }

  /**
   * The state in words: `{ key, text, tone, state, quietMs?, notices }`. `notices` are what the
   * person should also see: forced voice processing, the readiness counts (parts missing, not
   * heard, being heard) and the device's (room for sound, lost keys, storage).
   */
  describe() {
    const state = this.handle.state();
    const out = describe(state, this.messages, this.now(), this.overlay);
    const notices = [];
    const forced = processingNotice(state, this.messages);
    if (forced) notices.push(forced);
    if (this.lastReadiness) notices.push(...this.lastReadiness.notices);
    if (this.device) notices.push(...this.device.list());
    return { ...out, notices };
  }

  /** The hub's last readiness, counted (`describeReadiness`); null before the first. */
  readiness() {
    return this.lastReadiness;
  }

  fromState(state) {
    if (!HANDING.has(state?.kind)) this.clear("handingOver", false);
    if (SETTLED.has(state?.kind)) this.clear("draining", false);
    this.emit("status", this.describe());
  }

  fromMessage(message) {
    sortMessage(message, (kind, value) => {
      if (kind === "handingOver") this.hold("handingOver", value, (value.waitMs ?? 1500) + 5000);
      else if (kind === "goAway")
        this.hold("draining", value, (value.retryAfterMs ?? 1000) + 10_000);
      else if (kind === "refusal" && value.kind === "draining") {
        this.hold("draining", value, (value.retryAfterMs ?? 1000) + 10_000);
      } else if (kind === "readiness") {
        this.lastReadiness = describeReadiness(value, this.messages);
        this.emit("readiness", this.lastReadiness);
        this.emit("status", this.describe());
      } else if (kind !== "refusal") {
        this.emit(kind, value);
        if (kind === "phrase") this.propose(value);
      }
    });
  }

  propose(phrase) {
    if (!this.lexicon || this.listeners.termProposals.size === 0) return;
    const proposals = proposeTerms(this.lexicon, phrase, this.termSettings);
    if (proposals) this.emit("termProposals", proposals);
  }

  /** An overlay the hub announced, until the state shows it is over or `ms` pass. */
  hold(name, value, ms) {
    this.clear(name, false);
    const timer = this.timers.set(() => this.clear(name), ms);
    timer?.unref?.();
    this.overlay[name] = { ...value, timer };
    this.emit("status", this.describe());
  }

  clear(name, tell = true) {
    const held = this.overlay[name];
    if (!held) return;
    this.timers.clear(held.timer);
    this.overlay[name] = null;
    if (tell) this.emit("status", this.describe());
  }

  emit(kind, value) {
    for (const listener of this.listeners[kind]) {
      try {
        listener(value);
      } catch {
        // A listener's own failure never stops the others.
      }
    }
  }

  on(kind, listener) {
    if (!this.listeners[kind]) throw new TypeError(`no event named ${kind}`);
    this.listeners[kind].add(listener);
    return () => this.listeners[kind].delete(listener);
  }

  onStatus(listener) {
    return this.on("status", listener);
  }
  onLiveWords(listener) {
    return this.on("liveWords", listener);
  }
  onPhrase(listener) {
    return this.on("phrase", listener);
  }
  onDiscard(listener) {
    return this.on("discard", listener);
  }
  onNotHeard(listener) {
    return this.on("notHeard", listener);
  }
  onMissing(listener) {
    return this.on("missing", listener);
  }
  onSegment(listener) {
    return this.on("segment", listener);
  }
  onReadiness(listener) {
    return this.on("readiness", listener);
  }
  onTermProposals(listener) {
    return this.on("termProposals", listener);
  }
  onCaptureHint(listener) {
    return this.on("captureHint", listener);
  }

  // shruti-browser's own, passed through.
  onState(listener) {
    return this.handle.onState(listener);
  }
  onMessage(listener) {
    return this.handle.onMessage(listener);
  }
  onCaptureMark(listener) {
    return this.handle.onCaptureMark(listener);
  }
  onCaptureStopped(listener) {
    return this.handle.onCaptureStopped(listener);
  }
  onResumeWanted(listener) {
    return this.handle.onResumeWanted?.(listener) ?? (() => {});
  }
  onLevel(listener) {
    return this.handle.onLevel(listener);
  }
  speak(sink, options) {
    return this.handle.speak(sink, options);
  }
  takeOver(sink, options) {
    return this.handle.takeOver(sink, options);
  }
  label(label) {
    return this.handle.label(label);
  }
  stopSpeaking() {
    return this.handle.stopSpeaking();
  }
  pause() {
    return this.handle.pause();
  }
  unpause() {
    return this.handle.unpause();
  }
  micFailed(code) {
    return this.handle.micFailed(code);
  }
  feed(pcm, options) {
    return this.handle.feed(pcm, options);
  }
  send(command) {
    return this.handle.send(command);
  }
  synced() {
    return this.handle.synced();
  }

  /** This tab leaves the dictation; Ohi's listeners and timers go with it. */
  async leave() {
    this.dispose();
    return this.handle.leave();
  }

  dispose() {
    for (const off of this.offs) off();
    this.clear("handingOver", false);
    this.clear("draining", false);
    for (const set of Object.values(this.listeners)) set.clear();
  }
}
