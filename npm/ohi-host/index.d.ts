// Types of @fhr-den/ohi-host: the host binding of Ohi over the HTTP contract of Shruti's hub
// (docs/host-api.md of Shruti). Node.js 22 or later; ESM only.

import type { IncomingMessage, ServerResponse } from "node:http";
import type { Readable } from "node:stream";
import type {
  AlertReport, Commit, CommitEvent, DeviceStats, DeviceStatsReport, EventView, PulledItem, Report,
} from "./types/pull.js";

/** A plain Node handler: `http.createServer(handler)`, or `app.use("/hooks", handler)`. */
export type Handler = (request: IncomingMessage, response: ServerResponse) => Promise<void>;
/** The hub's token: one, a list while rotating, or null to check none (on purpose). */
export type HubToken = string | string[] | null;
export type Role = "speaker" | "editor" | "viewer";

// ------------------------------------------------------------------------------ hooks

/** An ask as the hub sends it. */
export type Ask =
  | { kind: "open"; profile: string; role: Role }
  | { kind: "attach" | "message"; dictationId: string; role: Role }
  | { kind: string; [key: string]: unknown };

/** An ask, typed: a new dictation of a profile, or an existing dictation. */
export type Target =
  | { kind: "open"; profile: string; role: Role }
  | { kind: "dictation"; dictationId: string; role: Role; message: boolean };

export function targetOf(ask: unknown): Target | null;

/** The W3C traceparent, read. */
export interface Trace {
  traceId: string;
  parentId: string;
  flags: string;
  sampled: boolean;
  value: string;
}

/** What every hook callback is given besides its own fields. */
export interface HookContext {
  /** The hub's traceparent (it sends one to the vocabulary hook), or null. */
  traceparent: string | null;
  trace: Trace | null;
  /** Aborted at the callback's deadline. */
  signal: AbortSignal;
}

export interface IdentifyRequest extends HookContext {
  /** The ticket the client presented. */
  token: string;
  /** The client's address, as the hub saw it. */
  peer: string | null;
}

export interface Identity {
  principal: string;
  onBehalfOf?: string | null;
  tenant?: string | null;
}

export interface AuthoriseRequest extends HookContext {
  principal: string;
  onBehalfOf: string | null;
  tenant: string | null;
  /** As the hub sent it. */
  ask: Ask;
  /** Its typed reading. */
  target: Target;
}

export type AuthoriseAnswer = boolean | { allow: boolean; reason?: string };

export interface VocabularyRequest extends HookContext {
  dictationId: string;
}

/** A term for the vocabulary or for Nighantu. */
export interface Term {
  id?: string;
  text: string;
  aliases?: string[];
  prior?: number;
}

export type Priors = Map<string, number> | Record<string, number>;

export type VocabularyAnswer =
  Array<string | Term> | { terms: Array<string | Term>; priors?: Priors } | null | undefined;

export interface HooksOptions {
  identify(request: IdentifyRequest): Promise<Identity | null | false> | Identity | null | false;
  authorise(request: AuthoriseRequest): Promise<AuthoriseAnswer> | AuthoriseAnswer;
  vocabulary?(request: VocabularyRequest): Promise<VocabularyAnswer> | VocabularyAnswer;
  token: HubToken;
  /** Default "/hooks". */
  prefix?: string;
  /** Each callback's deadline, default 1500 ms. */
  timeoutMs?: number;
  /** Default 200. */
  vocabularyLimit?: number;
  onError?(error: unknown, where: { hook: "identify" | "authorise" | "vocabulary" }): void;
}

export function hooksHandler(options: HooksOptions): Handler;

// -------------------------------------------------------------------------- vocabulary

export const VOCABULARY_MAX: 200;
export const WORD_CHARS_MAX: 64;
export function rankTerms(
  terms: Array<string | Term> | null | undefined,
  options?: { limit?: number; priors?: Priors; aliases?: boolean },
): string[];
export function mergePriors(...layers: Array<Priors | null | undefined>): Map<string, number>;
export function priorOf(value: unknown): number;

// ------------------------------------------------------------------------------ admin

/** A failed admin call. `status` is 0 when the hub was not reached. */
export class AdminError extends Error {
  constructor(
    status: number,
    body: unknown,
    options?: { retryAfterMs?: number | null; cause?: unknown },
  );
  status: number;
  body: unknown;
  problem: string | null;
  path: string | null;
  retryAfterMs: number | null;
  /** "refused": final; "unavailable": send the same call again later. */
  readonly kind: "refused" | "unavailable";
  readonly draining: boolean;
  readonly retryable: boolean;
}
export class AdminRefused extends AdminError {}
export class AdminUnavailable extends AdminError {}
export function adminError(
  status: number,
  body: unknown,
  options?: object,
): AdminRefused | AdminUnavailable;

/** Whom a dictation is for. */
export interface DictationTarget {
  onBehalfOf?: string;
  tenant?: string;
}

export interface DictationEntry {
  dictationId: string;
  profile: string | null;
  onBehalfOf: string | null;
  tenant: string | null;
  label: string | null;
  sessions: number;
  speaker: boolean;
  latestSeq: number;
  ackedSeq: number;
  expiresAtMs: number | null;
}

export interface Metrics {
  samples: Array<{ name: string; labels: Record<string, string>; value: number }>;
  /** The sum of a series' samples whose labels include those given. */
  get(name: string, labels?: Record<string, string>): number;
}

export function parseMetrics(text: string): Metrics;

export class AdminClient {
  constructor(options: {
    url: string;
    token: string;
    healthUrl?: string;
    metricsToken?: string;
    timeoutMs?: number;
    fetch?: typeof fetch;
  });
  call(
    method: string,
    path: string,
    body?: unknown,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<any>;
  /** `dictation`: the host's label (or null); resolves with the new dictation's id. */
  open(dictation: string | null, target: DictationTarget, profile: string): Promise<string>;
  dictations(target?: DictationTarget): Promise<DictationEntry[]>;
  end(dictationId: string, reason?: string): Promise<void>;
  grant(grant: {
    dictationId: string;
    person: string;
    roles: Role[];
    untilMs?: number;
  }): Promise<void>;
  revoke(grant: { dictationId: string; person: string }, reason: string): Promise<void>;
  pull(options?: {
    tenant?: string;
    max?: number;
    waitMs?: number;
    signal?: AbortSignal;
  }): Promise<PulledItem[]>;
  ack(acks: Array<{ dictationId: string; seq: number }>): Promise<void>;
  live(on: boolean): Promise<boolean>;
  liveState(): Promise<boolean>;
  drain(options?: { graceMs?: number }): Promise<{ draining: true; graceMs: number | null }>;
  duplicates(counts: { refused?: number; passed?: number }): Promise<void>;
  healthz(): Promise<boolean>;
  readyz(): Promise<boolean>;
  metrics(): Promise<Metrics>;
}

export * from "./types/pull.js";

// -------------------------------------------------------------------------- committer

export interface Marker {
  dictationId: string;
  /** The last_event_seq to write in the same transaction as the events. */
  seq: number;
}

export interface CommitterOptions {
  admin: Pick<AdminClient, "pull" | "ack"> & Partial<Pick<AdminClient, "duplicates">>;
  /** Write the events and the marker in ONE transaction; the ack follows only once it resolves. */
  storeBatch(events: CommitEvent[], marker: Marker): Promise<void | { duplicates?: number }>;
  /** The last_event_seq the host's database holds for a dictation (0 for none). */
  lastSeq(dictationId: string): Promise<number> | number;
  report?(item: Report): unknown;
  terms?: TermMatcher;
  onTerms?(found: TermsFound): Promise<void> | void;
  onError?(error: unknown): void;
  tenant?: string;
  max?: number;
  waitMs?: number;
  firstPauseMs?: number;
  maxPauseMs?: number;
  reportsKeptMax?: number;
}

export interface RoundResult {
  stored: number;
  skipped: number;
  reports: number;
  acks: Array<{ dictationId: string; seq: number }>;
}

export class StoreError extends Error {
  failures: Array<{ dictationId: string; error: unknown }>;
}

export class Committer {
  constructor(options: CommitterOptions);
  round(options?: { signal?: AbortSignal }): Promise<RoundResult>;
  run(options?: { onError?(error: unknown): void }): Promise<void>;
  stop(): void;
  countDuplicates(counts: { refused?: number; passed?: number }): void;
  pauseAfter(error: unknown, failures: number): number;
}

export function memoryStore(initial?: Record<string, number>): {
  events: CommitEvent[];
  lastSeqs: Map<string, number>;
  lastSeq(dictationId: string): Promise<number>;
  storeBatch(events: CommitEvent[], marker: Marker): Promise<void>;
};

// ------------------------------------------------------------------------------ sound

export const SOUND_BYTES_MAX: number;
export const WAV_HEADER_BYTES: 44;

/** A forwarded part's names, read from the hub's headers; its digests already checked. */
export interface SoundMeta {
  dictationId: string;
  part: number;
  partStart: number | null;
  /** SHA-256 of the whole WAV body. */
  sha256: string;
  /** SHA-256 of the samples: the phrase's soundSha256 (null from a hub that does not send it). */
  soundSha256: string | null;
  tenant: string | null;
  onBehalfOf: string | null;
  traceparent: string | null;
  bytes: number;
  /** Aborted at the deadline. */
  signal: AbortSignal;
}

export type KeepAnswer = 204 | 410;
export type Keep = (meta: SoundMeta, wav: Readable) => Promise<KeepAnswer> | KeepAnswer;
export interface SoundArchive {
  keep: Keep;
}

export function soundSink(options: {
  keep: Keep | SoundArchive;
  token: HubToken;
  timeoutMs?: number;
  bytesMax?: number;
  onError?(error: unknown, meta: SoundMeta): void;
}): Handler;
export function checkDigests(
  wav: Buffer,
  digests: { sha256: string; soundSha256: string | null },
): void;
export function wavBytes(wav: Readable | Buffer, max?: number): Promise<Buffer>;

export function fileArchive(options: {
  folder: string;
  gone?(meta: SoundMeta): Promise<boolean> | boolean;
}): SoundArchive & {
  has(part: { dictationId: string; part: number; sha256: string }): Promise<boolean>;
};

export class SmritiError extends Error {
  status: number;
  code: string;
  retryable: boolean;
}
export function smritiArchive(options: {
  url?: string;
  socketPath?: string;
  token?: string;
  tokenFile?: string;
  labels?(meta: SoundMeta): Promise<Record<string, string>> | Record<string, string>;
  gone?(meta: SoundMeta): Promise<boolean> | boolean;
  timeoutMs?: number;
}): SoundArchive;
export function soundLabels(meta: Partial<SoundMeta>): Record<string, string>;
export function checkLabels(labels: Record<string, string>): Record<string, string>;
export function uploadKey(meta: { dictationId: string; part: number; sha256: string }): string;

// ------------------------------------------------------------------------------- nadi


export interface DeviceStatsView {
  dictationId: string | null;
  tenant: string | null;
  onBehalfOf: string | null;
  traceparent: string | null;
  seq: number | null;
  final: boolean;
  stats: DeviceStats;
}

export interface AlertView {
  budget: string;
  meaning: string | null;
  value: number | null;
  limit: number | null;
  dictationId: string | null;
  part: number | null;
  site: string | null;
}

export const ALERT_BUDGETS: Readonly<Record<"P6" | "P7" | "P13", string>>;
export function readDeviceStats(item: unknown): DeviceStatsView | null;
export function readAlert(item: unknown): AlertView | null;
export function nadiReports(callbacks?: {
  onDeviceStats?(stats: DeviceStatsView, item: DeviceStatsReport): unknown;
  onAlert?(alert: AlertView, item: AlertReport): unknown;
  onOther?(item: Report): unknown;
}): (item: Report) => Promise<unknown>;
export function childTraceparent(parent: string | null | undefined): string | null;
export function parseTraceparent(value: unknown): Trace | null;

// ------------------------------------------------------------------------------ terms

/** A term proposal of Nighantu (@fhr-den/symlab-shruti-nighantu's `Proposal`). */
export interface TermProposal {
  span: [number, number];
  heard: string;
  termId: string;
  termText: string;
  matched: string;
  scorePermille: number;
  kind: "exact" | "folded" | "edit" | "phonetic" | "transliterated";
  distance?: number;
  others: unknown[];
  attached: Array<{ span: [number, number]; text: string; kind: "number" | "unit" | "pattern" }>;
}

export interface TermsFound {
  dictationId: string;
  seq: number;
  part: number | null;
  phraseKey: string | null;
  text: string;
  fromUnvoiced: boolean;
  traceparent: string | null;
  proposals: TermProposal[];
}

export interface Caller {
  dictationId: string;
  tenant: string | null;
  onBehalfOf: string | null;
}

export interface TermMatcher {
  match(commit: Commit | EventView): Promise<TermsFound | null>;
  forget?(): void;
}

export function termMatcher(options: {
  terms(who: Caller): Promise<Term[]> | Term[];
  priors?(who: Caller): Promise<Priors> | Priors;
  cacheKey?(who: Caller): string;
  settings?: Record<string, unknown>;
  units?: string[];
  nighantu?: unknown;
  cacheSize?: number;
  cacheMs?: number;
}): Required<TermMatcher>;
export function withPriors(terms: Term[], priors: Priors | null | undefined): Term[];
export function loadNighantu(): Promise<any>;
