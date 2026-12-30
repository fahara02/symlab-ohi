// The committer: stores every committed event exactly once, by dictation and seq. Pull, store,
// then ack; a redelivered event (an ack that was lost, a crash before the ack) is skipped by the
// binding's own marker, so nothing is stored twice and nothing is lost. Reports (lost,
// soundNotForwarded, lostOnDevice, deviceStats, alert and kinds added later) are handed on once
// and kept to try again when the binding's handler fails, since the hub gives each only once.

import { classify, describe } from "./commits.js";

/** One dictation's events could not all be stored this round; the rest of the round went on. */
export class StoreError extends Error {
  constructor(failures) {
    super(`storing failed for ${failures.length} dictation(s): ${failures[0].error?.message}`, {
      cause: failures[0].error,
    });
    this.name = "StoreError";
    this.failures = failures;
  }
}

/** A marker in memory: for tests and for a binding whose store dedupes by itself. */
export function memoryMarker(initial = {}) {
  const marks = new Map(Object.entries(initial));
  return {
    marks,
    get: async (dictationId) => marks.get(dictationId) ?? 0,
    set: async (dictationId, seq) => void marks.set(dictationId, Math.max(marks.get(dictationId) ?? 0, seq)),
  };
}

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

/**
 * Options:
 * - admin: an AdminClient (or anything with `pull`, `ack` and, optionally, `duplicates`)
 * - store(commit, view): the binding's write of one event, or
 * - storeBatch({ dictationId, commits, views }): every new event of one dictation, in seq order,
 *   to write in ONE transaction together with the binding's marker
 * - marker: `{ get(dictationId) → seq | 0, set(dictationId, seq) }`, kept durably beside the
 *   store (with `storeBatch`, `set` is not called: the batch writes the marker itself)
 * - report(item): reports, each once (see nadiReports); failures are kept and tried again
 * - terms: a termMatcher, and onTerms(found): term proposals for each stored phrase
 * - onError(error): a round, a report or a term match that failed
 * - tenant, max (200), waitMs (20 s), firstPauseMs (1 s), maxPauseMs (60 s), reportsKeptMax
 *
 * `store` (or `storeBatch`) may resolve with `"duplicate"` (or, for a batch, `{ duplicates }`)
 * when the binding found an event already kept under another key (a re-homed phrase): it is
 * counted as a duplicate refused, which the committer reports to the hub (P7).
 */
export class Committer {
  constructor(options) {
    const { admin, store, storeBatch, marker, report = () => {}, terms, onTerms } = options;
    if (!admin || typeof admin.pull !== "function" || typeof admin.ack !== "function") {
      throw new TypeError("admin is required");
    }
    if (!store === !storeBatch) throw new TypeError("give exactly one of store or storeBatch");
    if (typeof marker?.get !== "function" || (store && typeof marker.set !== "function")) {
      throw new TypeError("marker { get, set } is required (get alone with storeBatch)");
    }
    Object.assign(this, { admin, store, storeBatch, marker, report, terms, onTerms });
    this.onError = options.onError ?? (() => {});
    this.tenant = options.tenant;
    this.max = options.max ?? 200;
    this.waitMs = options.waitMs ?? 20_000;
    this.firstPauseMs = options.firstPauseMs ?? 1_000;
    this.maxPauseMs = options.maxPauseMs ?? 60_000;
    this.reportsKeptMax = options.reportsKeptMax ?? 10_000;
    this.pending = [];
    this.duplicates = { refused: 0, passed: 0 };
    this.running = false;
    this.busy = false;
    this.controller = null;
  }

  /** Adds to the duplicates the next round reports to the hub. */
  countDuplicates({ refused = 0, passed = 0 }) {
    this.duplicates.refused += refused;
    this.duplicates.passed += passed;
  }

  /**
   * One round: hand on kept reports, pull, hand on new reports, store each dictation's new
   * events in order, ack what is stored, report duplicates. Resolves with `{ stored, skipped,
   * reports, acks }`; rejects with a StoreError after acking the dictations that did store.
   */
  async round({ signal } = {}) {
    if (this.busy) throw new Error("a round is already under way");
    this.busy = true;
    try {
      return await this.roundOnce(signal);
    } finally {
      this.busy = false;
    }
  }

  async roundOnce(signal) {
    const retry = this.pending.splice(0);
    let reports = await this.handOn(retry);
    const items = await this.admin.pull({ tenant: this.tenant, max: this.max, waitMs: this.waitMs, signal });
    const byDictation = new Map();
    const fresh = [];
    for (const item of items) {
      const sort = classify(item);
      if (sort === "event") {
        if (!byDictation.has(item.dictationId)) byDictation.set(item.dictationId, []);
        byDictation.get(item.dictationId).push(item);
      } else fresh.push(sort === "report" ? item : { kind: "ohi.malformed", item });
    }
    reports += await this.handOn(fresh);
    const acks = [];
    const failures = [];
    let stored = 0;
    let skipped = 0;
    for (const [dictationId, commits] of byDictation) {
      const done = await this.dictation(dictationId, commits, acks);
      stored += done.stored;
      skipped += done.skipped;
      if (done.error) failures.push({ dictationId, error: done.error });
    }
    await this.admin.ack(acks);
    await this.reportDuplicates();
    if (failures.length > 0) throw new StoreError(failures);
    return { stored, skipped, reports, acks };
  }

  /** Hands reports on; one whose handler fails is kept for the next round. */
  async handOn(items) {
    let handed = 0;
    for (const item of items) {
      try {
        await this.report(item);
        handed += 1;
      } catch (error) {
        this.onError(error);
        this.pending.push(item);
        if (this.pending.length > this.reportsKeptMax) this.pending.shift();
      }
    }
    return handed;
  }

  /** Stores one dictation's new events; pushes its ack. */
  async dictation(dictationId, commits, acks) {
    const bySeq = new Map(commits.map((c) => [c.seq, c]));
    const ordered = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
    const done = Number((await this.marker.get(dictationId)) ?? 0);
    const news = ordered.filter((c) => c.seq > done);
    const skipped = ordered.length - news.length;
    this.duplicates.refused += skipped;
    if (news.length > 0 && news[0].seq !== done + 1) {
      await this.handOn([{ kind: "ohi.seqGap", dictationId, after: done, next: news[0].seq }]);
    }
    let reached = ordered.length > 0 && ordered[0].seq <= done ? Math.min(done, ordered.at(-1).seq) : 0;
    let stored = 0;
    let error = null;
    try {
      if (this.storeBatch) {
        if (news.length > 0) await this.batch(dictationId, news);
        stored = news.length;
        if (news.length > 0) reached = news.at(-1).seq;
      } else {
        for (const commit of news) {
          await this.one(commit);
          stored += 1;
          reached = commit.seq;
        }
      }
    } catch (caught) {
      error = caught;
    }
    if (reached > 0) acks.push({ dictationId, seq: reached });
    await this.matchTerms(news.slice(0, stored));
    return { stored, skipped, error };
  }

  async one(commit) {
    const outcome = await this.store(commit, describe(commit));
    await this.marker.set(commit.dictationId, commit.seq);
    if (outcome === "duplicate") this.duplicates.refused += 1;
  }

  async batch(dictationId, commits) {
    const outcome = await this.storeBatch({ dictationId, commits, views: commits.map(describe) });
    if (Number.isSafeInteger(outcome?.duplicates)) this.duplicates.refused += outcome.duplicates;
  }

  /** Term proposals for the stored phrases; a failure is told, never fatal. */
  async matchTerms(commits) {
    if (!this.terms || !this.onTerms) return;
    for (const commit of commits) {
      try {
        const found = await this.terms.match(commit);
        if (found) await this.onTerms(found);
      } catch (error) {
        this.onError(error);
      }
    }
  }

  async reportDuplicates() {
    const { refused, passed } = this.duplicates;
    if ((refused === 0 && passed === 0) || typeof this.admin.duplicates !== "function") return;
    try {
      await this.admin.duplicates({ refused, passed });
      this.duplicates.refused -= refused;
      this.duplicates.passed -= passed;
    } catch (error) {
      this.onError(error); // kept for the next report
    }
  }

  /**
   * Runs rounds until `stop()`. A failed round is told to `onError` and tried again after a
   * growing, jittered pause (from `firstPauseMs`, at most `maxPauseMs`), or after the hub's
   * `retryAfterMs` while it drains. Resolves once stopped.
   */
  async run({ onError } = {}) {
    if (onError) this.onError = onError;
    this.running = true;
    let failures = 0;
    while (this.running) {
      this.controller = new AbortController();
      try {
        await this.round({ signal: this.controller.signal });
        failures = 0;
      } catch (error) {
        if (!this.running) break;
        this.onError(error);
        failures += 1;
        await sleep(this.pauseAfter(error, failures), this.controller.signal);
      }
    }
    this.controller = null;
  }

  /** The pause before the next round after `failures` failed rounds in a row. */
  pauseAfter(error, failures) {
    if (error?.draining && Number.isSafeInteger(error.retryAfterMs)) return error.retryAfterMs;
    const ceiling = Math.min(this.maxPauseMs, this.firstPauseMs * 2 ** Math.min(failures - 1, 20));
    return Math.max(this.firstPauseMs / 2, Math.round(ceiling * (0.5 + Math.random() / 2)));
  }

  /** Stops after the round under way; a long pull waiting for news is let go at once. */
  stop() {
    this.running = false;
    this.controller?.abort();
  }
}
