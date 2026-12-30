// Types of what the committer's pull gives: committed events, their typed reading, and the
// reports. Part of @fhr-den/ohi-host's index.d.ts.

export interface Segment {
  after: "deviceChange" | "micLost" | "gap" | string;
  why?: string;
  samples?: number;
  sampleRate?: number;
}

/** A committed event as the hub sends it: `{ seq, at, kind, ... }` (Shruti's javascript.md). */
export interface HubEvent {
  seq: number;
  at?: number;
  kind: string;
  [key: string]: unknown;
}

/** A dictation's committed event in a pull. */
export interface Commit {
  dictationId: string;
  seq: number;
  tenant: string | null;
  onBehalfOf: string | null;
  traceparent: string | null;
  event: HubEvent;
}

export type PartEnding = "phrase" | "notHeard" | "discarded" | "missing";

/** An event, read typed. Fields an event does not carry are null. */
export interface EventView {
  dictationId: string;
  seq: number;
  kind: string | null;
  tenant: string | null;
  onBehalfOf: string | null;
  traceparent: string | null;
  part: number | null;
  /** The last part of a missing run. */
  last: number | null;
  ending: PartEnding | null;
  /** A phrase's or notHeard's start, a discarded part's partStart, on the dictation's clock. */
  start: number | null;
  length: number | null;
  /** A missing run's range; `to` is null while its end is not known (a hold not over yet). */
  from: number | null;
  to: number | null;
  /** A discarded part's why: "silent" or "short". */
  why: string | null;
  /** A notHeard's reason: "unvoiced", "tooShort", "emptyAnswer", "allFailed", ... */
  reason: string | null;
  unvoiced: boolean;
  fromUnvoiced: boolean;
  segment: Segment | null;
  soundSha256: string | null;
  rehomedFrom: { dictationId: string; part: number } | null;
  label: string | null;
  saidAtMs: number | null;
  text: string | null;
  /** False for an event kind this version does not read; still stored. */
  known: boolean;
}

/** A committed event with its typed reading, as storeBatch gets it. */
export interface CommitEvent extends Commit {
  view: EventView;
}

export interface LostReport {
  kind: "lost";
  dictationId: string;
  tenant: string | null;
  onBehalfOf: string | null;
  fromSeq: number;
  toSeq: number;
  phrases: number;
  words: number;
}
export interface SoundNotForwardedReport {
  kind: "soundNotForwarded";
  dictationId: string;
  part: number;
  why: "holdExpired" | "spoolFull" | "spoolFailed" | string;
}
export interface LostOnDeviceReport {
  kind: "lostOnDevice";
  dictationId: string;
  tenant: string | null;
  onBehalfOf: string | null;
  part: number;
  last: number;
  why: "keyLost" | "evicted" | string;
  bytes: number;
}
export interface DeviceStatsReport {
  kind: "deviceStats";
  dictationId: string;
  tenant: string | null;
  onBehalfOf: string | null;
  traceparent: string | null;
  stats: DeviceStats;
}
export interface AlertReport {
  kind: "alert";
  budget: "P6" | "P7" | "P13" | string;
  value: number;
  limit: number;
  dictationId: string | null;
  part: number | null;
  site: string | null;
}
/** The committer's own: a seq past the host's last_event_seq, or an item it could not read. */
export interface SeqGapReport {
  kind: "ohi.seqGap";
  dictationId: string;
  after: number;
  next: number;
}
export interface MalformedReport {
  kind: "ohi.malformed";
  item: unknown;
}
/** A report of a kind added after this version: passed on as it came. */
export interface OtherReport {
  kind: string;
  [key: string]: unknown;
}

export type Report =
  | LostReport
  | SoundNotForwardedReport
  | LostOnDeviceReport
  | DeviceStatsReport
  | AlertReport
  | SeqGapReport
  | MalformedReport
  | OtherReport;

export type PulledItem = Commit | Report;

export const REPORT_KINDS: readonly string[];
export const PART_ENDINGS: readonly PartEnding[];
export function classify(item: unknown): "event" | "report" | "malformed";
export function describe(commit: Commit): EventView;
/** The key a phrase is kept once by: its origin when re-homed, else `dictationId/part`. */
export function phraseKey(view: EventView): string | null;
export function accountSamples(views: Array<Partial<EventView>>): {
  parts: number;
  samples: number;
  problems: Array<{
    kind: "twice" | "gap" | "overlap" | "partHole";
    part: number;
    from?: number;
    to?: number;
  }>;
};


/** What a device measured, as its `stats` command said (every field but `seq` optional). */
export interface DeviceStats {
  seq: number;
  final?: boolean;
  clickToFirstFrameMs?: number;
  stopToDrainedMs?: number;
  keptParts?: number;
  keptBytes?: number;
  quota?: "ok" | "quotaLow" | "quotaFull" | "unknown";
  silentSamples?: number;
  discarded?: { silent?: number; short?: number };
  longTasks?: number;
  longTaskMaxMs?: number;
  heapBytes?: number;
  reconnects?: number;
  resumedMs?: number[];
  catchUpPermille?: number;
  [key: string]: unknown;
}
