// Types of @fhr-den/ohi-browser: Ohi's browser entry over @fhr-den/symlab-shruti-browser.

import type {
  BrowserStats,
  CaptureMark,
  CutPolicy,
  Cutting,
  DictationHandle,
  Dropped,
  KeptDictation,
  QuotaOptions,
  QuotaStatus,
  Role,
  SanchayEvent,
  ServerMessage,
  StorageStatus,
  TabState,
  Transport,
  IssuedToken,
} from "@fhr-den/symlab-shruti-browser";

export type { CaptureMark, CutPolicy, Cutting, Role, TabState, IssuedToken };
export { ShrutiBrowserError, micReadiness, decodeToPcm16 } from "@fhr-den/symlab-shruti-browser";

/** A way of speaking: the hub profile it opens and the browser's cut policy. */
export interface Preset {
  name: string;
  /** The hub profile (presets/profiles/); null for a host's own preset that names none. */
  profile: string | null;
  /** What `open(target)` asks for when the host names no role. */
  role: Role;
  cutting: Cutting;
}

export type PresetName = "dictation" | "conversation" | "hold-to-talk";

/** dictation, conversation (silence merged: `voicedRule: "share"`) and hold-to-talk. */
export declare const PRESETS: Readonly<Record<PresetName, Readonly<Preset>>>;

/** A preset by name (also "holdToTalk"), or the host's own; throws a TypeError otherwise. */
export declare function resolvePreset(
  preset?: PresetName | "holdToTalk" | Partial<Preset> | CutPolicy,
): Readonly<Preset>;

/**
 * The hub's release. "1.1": Shruti's hub 1.1.0-rc.9 or later (1.1.1 is the release), everything
 * on. "1.0": any older hub (1.0.x and the 1.1 release candidates before rc.9): handOver,
 * segmentMarks, discardRanges, journal.reportLost and Nadi off, as such a hub refuses them.
 */
export type HubRelease = "1.1" | "1.0";

/** The bridge settings Ohi passes to shruti-browser for a hub release. */
export interface BridgeSettings {
  handOver: boolean;
  segmentMarks: boolean;
  discardRanges: boolean;
  reportLost: boolean;
  nadi: boolean;
}

export declare const HUBS: Readonly<Record<HubRelease, Readonly<BridgeSettings>>>;

/** The settings for `hub`, with the host's overrides; turning on what the hub refuses throws. */
export declare function hubSettings(
  hub?: HubRelease,
  overrides?: {
    handOver?: boolean;
    segmentMarks?: boolean;
    discardRanges?: boolean;
    reportLost?: boolean;
  },
): BridgeSettings;

/** The signed-in person: their id owns the device journal's rows. */
export interface Person {
  id: string;
  /** Only to read rows an older shruti-browser (1.1.0-rc.7 and before) sealed under this key. */
  key?: () => Promise<CryptoKey>;
}

/** What a dictation is for, as the host's server knows it (a note, a meeting …). */
export type Target = unknown;

/** Nighantu's term matcher, or anything with its `find`. */
export interface TermFinder {
  find(text: string, settings?: unknown): TermProposal[];
}

/** One proposal of Nighantu (`@fhr-den/symlab-shruti-nighantu`'s Proposal). */
export interface TermProposal {
  span: [number, number];
  heard: string;
  termId: string;
  termText?: string;
  scorePermille: number;
  kind?: string;
  [key: string]: unknown;
}

export interface OhiOptions {
  /** The Ohi server (shruti-server), behind your gateway. */
  hubUrl: string;
  /** A fresh single-use ticket from your server, for a dictation or (no id) for opening. */
  ticket: (dictationId?: string) => Promise<IssuedToken>;
  /**
   * Your server opens or finds the target's dictation and resolves with its id. Without
   * `replacementFor`, it is also asked `{ replaces, target }` for a dictation that ended (`gone`)
   * before the hub had all its sound. `openCall` asks it `{ call, participant }`: one dictation
   * per participant of the call, as a dictation has one speaker.
   */
  dictationFor: (target: Target) => Promise<string>;
  /** A dictation in place of one that ended before the hub had all its sound; nothing: none. */
  replacementFor?: (oldDictationId: string, target: Target | null) => Promise<string | undefined>;
  /** The signed-in person; without one nothing is kept on the device. */
  person?: Person;
  /** A preset name or the host's own (default "dictation"). */
  preset?: PresetName | "holdToTalk" | Partial<Preset> | CutPolicy;
  /** The hub's release (default "1.1"): the bridge settings in one place. */
  hub?: HubRelease;
  /** Explicit bridge settings; each must agree with `hub`. */
  handOver?: boolean;
  segmentMarks?: boolean;
  discardRanges?: boolean;
  reportLost?: boolean;
  /** Nadi (Shruti's docs/nadi.md), each off unless asked; needs `hub: "1.1"`. */
  nadi?: { traceparent?: boolean; stats?: boolean };
  /**
   * The device journal. Default: nothing unconfirmed is dropped (no `bytesMax`, no `ageMaxMs`):
   * the quota governs. `false`: keep nothing on the device.
   */
  journal?:
    | false
    | { bytesMax?: number | null; ageMaxMs?: number | null; reportLost?: boolean; name?: string };
  quota?: QuotaOptions;
  /** Texts to replace, by key (see MESSAGES). */
  messages?: Partial<Record<MessageKey, string>>;
  /** Nighantu's proposals for each phrase: a lexicon, or one per target. */
  terms?: {
    lexicon: TermFinder | ((target: Target) => TermFinder | null | Promise<TermFinder | null>);
    settings?: unknown;
  };
  transport?: Transport;
  workerUrl?: string | URL;
  speakerSilentMs?: number;
  shedPreviewsAtBuffers?: number;
  /**
   * Ison's `startCapture`, for `openCall` (default: `@fhr-den/symlab-ison`'s, imported when the
   * first call needs it). Give your own to start from a prepared capture, or a test's fake.
   */
  startCapture?: (
    track: MediaStreamTrack,
    options: { sink: MessagePort } & Record<string, unknown>,
  ) => Promise<IsonCapture>;
  /** shruti-browser's reports, after Ohi has taken them into its notices. */
  onJournal?: (event: SanchayEvent) => void;
  onStorage?: (status: StorageStatus) => void;
  onDropped?: (dropped: Dropped) => void;
}

/** A createOhi call planned: the preset, the hub, and shruti-browser's options. */
export declare function plan(options: OhiOptions): {
  preset: Readonly<Preset>;
  hub: HubRelease;
  settings: BridgeSettings;
  browser: Record<string, unknown>;
};

export type MessageKey =
  | TabState["kind"]
  | "micLost"
  | "handingOver"
  | "draining"
  | "endedRevoked"
  | "endedGone"
  | "endedRefused"
  | "endedJournalFailed"
  | "endedSoundStopped"
  | "processingForced"
  | "quotaLow"
  | "keyLost"
  | "evicted"
  | "ephemeralStorage"
  | "notPersisted"
  | "storageLow"
  | "writeFailed"
  | "dropped"
  | "missing"
  | "notHeard"
  | "beingHeard"
  | "awaited"
  | "ready"
  | "NO_WORKER"
  | "NO_LOCKS"
  | "INVALID_OPTIONS"
  | "notSpeaker"
  | "wrongOwner"
  | "journalFailed"
  | "unsentKept"
  | "error";

/** Every text in English, by key; `{name}` is filled, `{s}` is a plural "s". */
export declare const MESSAGES: Readonly<Record<MessageKey, string>>;

export type Tone = "ok" | "info" | "warn" | "error";

/** A message to show: its key, text, tone and the values its text used. */
export interface Message {
  key: MessageKey | string;
  text: string;
  tone: Tone;
  params: Record<string, unknown>;
}

export interface Notice extends Message {
  /** The notice's own id (a key, or `key:dictationId`), for `dismiss`. */
  id?: string;
}

/** A dictation's state in words, with the notices beside it. */
export interface Status extends Message {
  state: TabState;
  /** While listening: how long since a voice was heard, by the page's clock. */
  quietMs?: number;
  notices: Notice[];
}

/** What the page knows that the state does not show yet. */
export interface Overlay {
  handingOver?: { waitMs?: number } | null;
  draining?: { retryAfterMs?: number } | null;
  heardAt?: number | null;
}

export declare function describe(
  state: TabState,
  messages?: Partial<Record<string, string>>,
  now?: number,
  overlay?: Overlay,
): Message & { state: TabState; quietMs?: number };

/** The hub's readiness, counted in parts. */
export interface ReadinessCounts {
  ready: boolean;
  broken: boolean;
  missing: number;
  notHeard: number;
  beingHeard: number;
  awaited: number;
  notices: Message[];
  readiness: Record<string, unknown>;
}

export declare function describeReadiness(
  readiness: Record<string, unknown> | null,
  messages?: Partial<Record<string, string>>,
): ReadinessCounts | null;
export declare function describeError(
  error: unknown,
  messages?: Partial<Record<string, string>>,
): Message & { error: unknown };
export declare function processingNotice(
  state: TabState,
  messages?: Partial<Record<string, string>>,
): Message | null;
export declare function partsIn(runs?: { first: number; last: number }[]): number;
export declare function fill(text: string, params?: Record<string, unknown>): string;

export interface LiveWords {
  part: number;
  settled: string;
  moving: string;
  /** settled, then moving. */
  text: string;
}

/** Why a capture segment ended, on the first part after it. */
export interface SegmentMark {
  part: number;
  on: "phrase" | "discard" | "notHeard";
  after: "deviceChange" | "micLost" | "gap";
  why?: string;
  samples?: number;
  sampleRate?: number;
}

export interface Phrase {
  seq: number;
  part: number;
  text: string;
  start?: number;
  length?: number;
  language?: string;
  confidence?: number | null;
  label?: string;
  saidAtMs?: number;
  soundSha256?: string;
  fromUnvoiced?: boolean;
  segment?: Omit<SegmentMark, "part" | "on">;
  [key: string]: unknown;
}

export interface Discard {
  seq: number;
  part: number;
  partStart?: number;
  length?: number;
  why?: "silent" | "short";
  segment?: Omit<SegmentMark, "part" | "on">;
}

export interface NotHeard {
  seq: number;
  part: number;
  start?: number;
  length?: number;
  reason: string;
  segment?: Omit<SegmentMark, "part" | "on">;
  [key: string]: unknown;
}

export interface Missing {
  seq: number;
  part: number;
  last: number;
  from: number;
  to: number | null;
}

export interface TermProposals {
  part: number;
  seq: number;
  text: string;
  proposals: TermProposal[];
}

/** A hint mark of Ison (1.4 on): for the person recording only. */
export type CaptureHint = Extract<CaptureMark, { type: "hint" }>;

type Off = () => void;

/** One dictation through Ohi: shruti-browser's handle, in words and events. */
export declare class OhiDictation {
  readonly handle: DictationHandle;
  readonly target: Target;
  readonly dictationId: string;
  readonly role: Role;
  state(): TabState;
  describe(): Status;
  readiness(): ReadinessCounts | null;
  onStatus(listener: (status: Status) => void): Off;
  onLiveWords(listener: (live: LiveWords) => void): Off;
  onPhrase(listener: (phrase: Phrase) => void): Off;
  onDiscard(listener: (discard: Discard) => void): Off;
  onNotHeard(listener: (notHeard: NotHeard) => void): Off;
  onMissing(listener: (missing: Missing) => void): Off;
  onSegment(listener: (segment: SegmentMark) => void): Off;
  onReadiness(listener: (readiness: ReadinessCounts) => void): Off;
  /** Needs `terms` in the options; only asked while someone listens. */
  onTermProposals(listener: (proposals: TermProposals) => void): Off;
  onCaptureHint(listener: (hint: CaptureHint) => void): Off;
  onState(listener: (state: TabState) => void): Off;
  onMessage(listener: (message: ServerMessage) => void): Off;
  onCaptureMark(listener: (mark: CaptureMark) => void): Off;
  onCaptureStopped(listener: (why: string) => void): Off;
  onResumeWanted(listener: () => void): Off;
  onLevel(listener: (level: number, voiced: boolean) => void): Off;
  speak(sink: MessagePort, options?: { source?: string; stop?: () => void }): Promise<void>;
  takeOver(sink: MessagePort, options?: { source?: string; stop?: () => void }): Promise<void>;
  label(label: string | null): Promise<void>;
  stopSpeaking(): Promise<void>;
  pause(): Promise<void>;
  unpause(): Promise<void>;
  micFailed(code: string): void;
  feed(pcm: Int16Array, options?: { language?: string }): Promise<void>;
  send(command: { kind: string; [key: string]: unknown }): Promise<ServerMessage>;
  synced(): Promise<void>;
  leave(): Promise<void>;
  dispose(): void;
}

/** What Ohi needs of an Ison capture session. */
export interface IsonCapture {
  readonly done: Promise<void>;
  stop(): Promise<void>;
}

/** What `dictationFor` is asked for a call tap: the call, and whose voice it is. */
export interface CallTarget {
  call: Target;
  participant: string;
}

export interface CallOptions {
  /**
   * Whose voice the track carries: 1 to 32 letters, digits, - or _. Every part is labelled with
   * it (shruti-browser's `label`), so each phrase says who spoke without diarization.
   */
  participant: string;
  /** Your call client's microphone track for the participant (or, with "remote", theirs). */
  track: MediaStreamTrack;
  /**
   * "mic" (default): the participant's own device taps its own microphone, so each voice is
   * captured once, by the device that has it. "remote": a remote party's track, captured beside
   * this device's microphone (when only one side records); one remote track per device at a
   * time. Never tap one voice on both sides: the second tap is refused (`speakerElsewhere`).
   */
  source?: "mic" | "remote";
  /** Asked of your authorise like `open`'s role; a tap captures, so only "speaker". */
  role?: "speaker";
  /** Ison's settings (`workletUrl`, `workerUrl`, `frameMs` …); Ohi gives the sink. */
  capture?: Record<string, unknown>;
  /** How often `track.enabled` is read, in ms (default 200, at least 20). */
  muteCheckMs?: number;
}

/** Why a call tap ended. */
export interface CallEnd {
  /**
   * "stopped": `stop()`. "trackEnded": the track ended (the participant left), at Ison's last
   * sample. "ended": Ison ended by itself. "failed": Ison failed (`error`). Otherwise the
   * worker's reason for taking the capture away: "replaced", "paused", "gone", "quotaFull" …
   */
  why: "stopped" | "trackEnded" | "ended" | "failed" | (string & {});
  error?: unknown;
}

/** One participant's track captured into their dictation. */
export declare class OhiCall {
  readonly participant: string;
  readonly source: "mic" | "remote";
  readonly track: MediaStreamTrack;
  /** The participant's dictation: its phrases, statuses and the rest. */
  readonly dictation: OhiDictation;
  /** Settles once, when the tap ends. */
  readonly ended: Promise<CallEnd>;
  /**
   * "capturing"; "muted" while the call client has the track off (the dictation paused, nothing
   * captured); "starting" and "muting" in between; "stopped" at the end.
   */
  state(): "starting" | "capturing" | "muting" | "muted" | "stopped";
  onChange(listener: (state: ReturnType<OhiCall["state"]>) => void): Off;
  /** Ison stops and drains, then the open part is cut and kept; the dictation stays attached. */
  stop(): Promise<CallEnd>;
  /** `stop()`, then this tab leaves the dictation. */
  leave(): Promise<void>;
}

export interface Ohi {
  readonly preset: Readonly<Preset>;
  readonly hub: HubRelease;
  readonly bridge: BridgeSettings;
  open(target: Target, role?: Role | { role?: Role }): Promise<OhiDictation>;
  /**
   * Captures one participant's track into their dictation of the call `target` (asked of
   * `dictationFor` as a {@link CallTarget}); resolves once Ison captures. A bad option throws a
   * TypeError before anything opens; a refused speak leaves the dictation and throws.
   */
  openCall(target: Target, options: CallOptions): Promise<OhiCall>;
  /** The device's notices: room for sound, lost keys, storage, dropped sound. */
  notices(): Notice[];
  onNotices(listener: (notices: Notice[]) => void): Off;
  dismiss(id: string): void;
  dictations(): Promise<Array<{ dictationId: string; role: Role; state: TabState }>>;
  onDictations(
    listener: (list: Array<{ dictationId: string; role: Role; state: TabState }>) => void,
  ): Off;
  kept(options?: { owner?: string }): Promise<KeptDictation[]>;
  purge(dictationId: string): Promise<Dropped>;
  storageState(): Promise<({ state: "ok" | "quotaLow" | "quotaFull" } & QuotaStatus) | null>;
  rotateKey(): Promise<{ rotatedAtMs: number }>;
  stats(): Promise<BrowserStats>;
  signOut(options?: { discard?: boolean }): Promise<{ dropped: Dropped[] }>;
  close(): Promise<void>;
}

export declare function createOhi(options: OhiOptions): Promise<Ohi>;

/** createOhi over another shruti-browser module (tests, emulated tabs). */
export declare function createOhiWith(
  engine: { openShrutiBrowser: (options: any) => Promise<any> },
  options: OhiOptions,
): Promise<Ohi>;

export declare function sortMessage(
  message: ServerMessage,
  emit: (kind: string, value: unknown) => void,
): string | null;
export declare function liveText(live: { settled?: string; moving?: string }): string;
export declare function proposeTerms(
  lexicon: TermFinder | null,
  phrase: { part: number; seq?: number; text: string },
  settings?: unknown,
): TermProposals | null;
