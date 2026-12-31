// A call's audio as dictations: a host hands Ohi one participant's track (its own microphone, by
// default) and Ohi captures it through Ison into that participant's dictation, every part
// labelled with the participant. Ohi holds no call; the host's call client gives the track.

/** shruti-browser's label: 1 to 32 letters, digits, - or _. */
const PARTICIPANT = /^[A-Za-z0-9_-]{1,32}$/;
const SOURCES = new Set(["mic", "remote"]);
const KEYS = new Set(["participant", "track", "source", "role", "capture", "muteCheckMs"]);
/** How often `track.enabled` is read: a call client mutes by turning it off, with no event. */
export const MUTE_CHECK_MS = 200;

/** Checks openCall's options: a TypeError names the first bad one, before anything opens. */
export function checkCall(options) {
  if (options === null || typeof options !== "object") {
    throw new TypeError("openCall: { participant, track } are required");
  }
  for (const key of Object.keys(options)) {
    if (!KEYS.has(key)) throw new TypeError(`openCall: no option named ${key}`);
  }
  const { participant, track, source, role, capture, muteCheckMs } = options;
  if (typeof participant !== "string" || !PARTICIPANT.test(participant)) {
    throw new TypeError("participant: 1 to 32 letters, digits, - or _ (it labels every part)");
  }
  if (!track || typeof track !== "object" || typeof track.addEventListener !== "function") {
    throw new TypeError("track: the participant's audio MediaStreamTrack");
  }
  if (track.kind !== "audio") throw new TypeError("track: an audio track");
  if (track.readyState === "ended") throw new TypeError("track: it has ended already");
  if (source !== undefined && !SOURCES.has(source)) {
    throw new TypeError('source: "mic" (the default) or "remote"');
  }
  if (role !== undefined && role !== "speaker") {
    throw new TypeError('role: "speaker" (a call tap captures sound)');
  }
  if (capture !== undefined) {
    if (capture === null || typeof capture !== "object") {
      throw new TypeError("capture: Ison's settings ({ workletUrl, workerUrl, frameMs … })");
    }
    if ("sink" in capture || "onEvent" in capture) {
      throw new TypeError("capture: Ohi gives Ison its sink; leave sink and onEvent out");
    }
  }
  if (muteCheckMs !== undefined && !(Number.isInteger(muteCheckMs) && muteCheckMs >= 20)) {
    throw new TypeError("muteCheckMs: a whole number of milliseconds, 20 or more");
  }
  return {
    participant,
    track,
    source: source ?? "mic",
    role: "speaker",
    capture: capture ?? {},
    muteCheckMs: muteCheckMs ?? MUTE_CHECK_MS,
  };
}

/**
 * One participant's track captured into a dictation. `context`: `{ dictation, startCapture,
 * timers }`, where `dictation` is an OhiDictation and `startCapture` Ison's.
 */
export class OhiCall {
  constructor(checked, context) {
    this.participant = checked.participant;
    this.source = checked.source;
    this.track = checked.track;
    this.settings = checked.capture;
    this.muteCheckMs = checked.muteCheckMs;
    this.dictation = context.dictation;
    this.startCapture = context.startCapture;
    this.timers = context.timers ?? { every: setInterval, cancel: clearInterval };
    this.current = null;
    this.phase = "starting";
    this.stopping = false;
    this.trackEnded = false;
    this.workerWhy = null;
    this.busy = Promise.resolve();
    this.listeners = new Set();
    this.ended = new Promise((resolve) => {
      this.resolveEnded = resolve;
    });
    this.onTrackEnded = () => {
      this.trackEnded = true;
      // Muted, nothing captures: the tap ends here. Capturing, Ison ends at the track's last
      // sample and says so (micLost "ended", then its end).
      if (this.phase === "muted") this.finish("trackEnded");
    };
    this.offStopped = this.dictation.onCaptureStopped((why) => {
      this.workerWhy = why;
    });
  }

  /** "starting", "capturing", "muted" or "stopped". */
  state() {
    return this.phase;
  }

  /** Each change of `state()`. */
  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  set(phase) {
    if (this.phase === phase) return;
    this.phase = phase;
    for (const listener of this.listeners) {
      try {
        listener(phase);
      } catch {
        // A listener's own failure changes nothing here.
      }
    }
  }

  /** The first capture; a refusal (speakerElsewhere, micElsewhere …) throws. */
  async start() {
    this.track.addEventListener("ended", this.onTrackEnded);
    try {
      await this.capture();
    } catch (error) {
      this.dispose();
      throw error;
    }
    this.set("capturing");
    this.watch = this.timers.every(() => this.checkMute(), this.muteCheckMs);
    this.watch?.unref?.();
    if (!this.track.enabled) this.checkMute();
  }

  /**
   * Speaks into the dictation from `source`, labels what follows with the participant (a label
   * lasts one capture), then starts Ison on the track.
   */
  async capture() {
    const { port1, port2 } = new MessageChannel();
    const current = { session: null, stopAsked: false };
    current.stop = () => {
      current.stopAsked = true;
      current.session?.stop().catch(() => {});
    };
    this.workerWhy = null;
    let speaking = false;
    try {
      await this.dictation.speak(port2, { source: this.source, stop: () => current.stop() });
      speaking = true;
      await this.dictation.label(this.participant);
      const settings = { ...this.settings, whenTrackEnds: "stop", sink: port1 };
      current.session = await this.startCapture(this.track, settings);
    } catch (error) {
      if (speaking) await this.dictation.stopSpeaking().catch(() => {});
      port1.close?.();
      throw error;
    }
    this.current = current;
    if (current.stopAsked) current.session.stop().catch(() => {});
    current.done = current.session.done.then(
      () => this.captureEnded(current, null),
      (error) => this.captureEnded(current, error),
    );
  }

  /** Ison's capture is over: muted on purpose, or the tap ends, with why. */
  captureEnded(current, error) {
    if (this.current !== current) return;
    this.current = null;
    if (this.phase === "muting") return;
    let why = "ended";
    if (this.stopping) why = "stopped";
    else if (this.trackEnded || this.track.readyState === "ended") why = "trackEnded";
    else if (error) why = "failed";
    else if (this.workerWhy && this.workerWhy !== "stopped") why = this.workerWhy;
    this.finish(why, error ?? undefined);
  }

  checkMute() {
    if (this.phase === "capturing" && !this.track.enabled) this.queue(() => this.mute());
    else if (this.phase === "muted" && this.track.enabled) this.queue(() => this.unmute());
  }

  queue(step) {
    this.busy = this.busy.then(step).catch((error) => this.finish("failed", error));
  }

  /**
   * The call client turned the track off: the dictation pauses (the capture stops at once, the
   * hub is told), so no silence stands in for the muted time.
   */
  async mute() {
    if (this.phase !== "capturing" || this.track.enabled) return;
    const current = this.current;
    this.set("muting");
    await this.dictation.pause();
    current?.stop();
    await current?.done;
    if (this.phase === "muting") this.set("muted");
    if (this.trackEnded) this.finish("trackEnded");
  }

  /** The track is on again: a new capture, labelled again, and the dictation goes on. */
  async unmute() {
    if (this.phase !== "muted" || !this.track.enabled) return;
    this.set("starting");
    await this.capture();
    if (this.phase === "starting") this.set("capturing");
  }

  /**
   * Stops the tap: Ison stops and drains its last frame, then the open part is cut and kept.
   * Resolves once it is; the dictation stays attached (`leave()` leaves it too).
   */
  async stop() {
    if (this.phase === "stopped") return this.ended;
    this.stopping = true;
    await this.busy;
    const current = this.current;
    if (current) {
      current.stop();
      await current.done;
    }
    await this.finish("stopped");
    return this.ended;
  }

  /** Stops the tap, then this tab leaves the dictation. */
  async leave() {
    await this.stop();
    return this.dictation.leave();
  }

  async finish(why, error) {
    if (this.phase === "stopped") return;
    this.set("stopped");
    this.current?.stop();
    this.dispose();
    // The open part cut and kept, if the worker still holds the capture.
    await this.dictation.stopSpeaking().catch(() => {});
    this.resolveEnded(error === undefined ? { why } : { why, error });
  }

  dispose() {
    this.timers.cancel(this.watch);
    this.track.removeEventListener("ended", this.onTrackEnded);
    this.offStopped?.();
  }
}
