// Types of @fhr-den/ohi-conformance: the kit every Ohi host binding must pass.

import type { IncomingMessage, ServerResponse } from "node:http";

type Handler = (request: IncomingMessage, response: ServerResponse) => unknown;

export interface PartNames {
  dictationId: string;
  part: number;
  sha256: string;
  soundSha256?: string;
}

export interface Binding {
  url?: string;
  hooksUrl?: string;
  soundUrl?: string | null;
  hooks?: Handler;
  sound?: Handler;
  hooksPath?: string;
  /** null when the binding keeps no sound. */
  soundPath?: string | null;
  token: string | null;
  soundToken?: string | null;
  ticket?(): Promise<string>;
  open?: { principal: string; onBehalfOf?: string | null; tenant?: string | null; profile: string };
  openProfile?: string;
  dictationId?: string;
  kept?(names: PartNames): Promise<{ kept: boolean; traceparent?: string | null } | null>;
  traces?(): Promise<string[] | null>;
  stored?(dictationId: string): Promise<Array<{ seq: number; traceparent?: string | null }> | null>;
  committer?: {
    start(hub: { adminUrl: string; adminToken: string }): Promise<void>;
    stop(): Promise<void>;
  };
  probe?: string;
  probeToken?: string;
}

export interface CheckResult {
  id: string;
  name: string;
  pass: boolean;
  found?: unknown;
  /** Why the check was not made. */
  skipped?: string;
}

export interface Outcome {
  pass: boolean;
  results: CheckResult[];
  counts: { checks: number; passed: number; failed: number; skipped: number };
}

export function runConformance(
  binding: Binding,
  options?: { hubTimeoutMs?: number; committerWaitMs?: number },
): Promise<Outcome>;
export function formatResults(outcome: Outcome): string;
export function check(binding: {
  hooksUrl: string;
  soundUrl?: string;
  token: string | null;
  knownTicket(): Promise<string>;
}): Promise<Array<{ name: string; pass: boolean; found: unknown }>>;

export class FakeHub {
  constructor(options?: { token?: string });
  token: string;
  url: string;
  events: unknown[];
  reports: unknown[];
  acked: Map<string, number>;
  dropAcks: number;
  acksSeen: number;
  pulls: number;
  duplicates: { refused: number; passed: number };
  load(items: { events?: unknown[]; reports?: unknown[] }): void;
  waiting(): unknown[];
  allAcked(): boolean;
  start(): Promise<FakeHub>;
  stop(): Promise<void>;
}

export function probeBinding(
  url: string,
  token: string | null,
): Required<Pick<Binding, "ticket" | "kept" | "traces" | "stored" | "committer">> & {
  offers(): Promise<{ traces: boolean; stored: boolean; kept: boolean }>;
};
export function conformanceWav(samples?: number): { wav: Buffer; pcm: Buffer };
export function phrases(dictationId: string, count: number, from?: number): unknown[];
