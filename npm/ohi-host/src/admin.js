// The host's calls to Ohi's server (Shruti's admin listener): dictations, grants, and the
// committer that stores every committed event exactly once.

export class AdminError extends Error {
  constructor(status, body) {
    super(`admin call answered ${status}`);
    this.name = "AdminError";
    this.status = status;
    this.body = body;
  }
}

export class AdminClient {
  /** `url`: the admin listener; `token`: its admin token. */
  constructor({ url, token, fetch: fetchImpl = globalThis.fetch }) {
    this.base = url.replace(/\/$/, "");
    this.token = token;
    this.fetch = fetchImpl;
  }

  async call(method, path, body) {
    const response = await this.fetch(`${this.base}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    const value = text ? JSON.parse(text) : null;
    if (!response.ok) throw new AdminError(response.status, value);
    return value;
  }

  /** Opens a dictation for a person, with no session; resolves with its id. */
  async open({ profile, onBehalfOf, tenant, label }) {
    const { dictationId } = await this.call("POST", "/v1/admin/dictations", { profile, onBehalfOf, tenant, label });
    return dictationId;
  }

  async list({ onBehalfOf, tenant } = {}) {
    const query = new URLSearchParams();
    if (onBehalfOf) query.set("onBehalfOf", onBehalfOf);
    if (tenant) query.set("tenant", tenant);
    const { dictations } = await this.call("GET", `/v1/admin/dictations${query.size ? `?${query}` : ""}`);
    return dictations;
  }

  end(dictationId, reason) {
    return this.call("POST", `/v1/admin/dictations/${encodeURIComponent(dictationId)}/end`, reason ? { reason } : {});
  }

  grant({ dictationId, person, roles, untilMs }) {
    return this.call("POST", "/v1/admin/grants", { dictationId, person, roles, untilMs });
  }

  /** Takes a grant back: the person's sessions there end at once, with the reason. */
  revoke({ dictationId, person, reason }) {
    return this.call("DELETE", "/v1/admin/grants", { dictationId, person, reason });
  }

  pull({ tenant, max = 200, waitMs = 20_000 } = {}) {
    const query = new URLSearchParams({ max: String(max), waitMs: String(waitMs) });
    if (tenant) query.set("tenant", tenant);
    return this.call("GET", `/v1/admin/commits?${query}`).then((v) => v.commits);
  }

  ack(acks) {
    return this.call("POST", "/v1/admin/commits/ack", { acks });
  }
}

/**
 * Stores every committed event exactly once.
 *
 * - `store(commit)`: the binding's write; must be idempotent by `(dictationId, seq)`.
 * - `marker`: `{ get(dictationId) → seq | 0, set(dictationId, seq) }`, kept in the binding's own
 *   database in the same transaction as `store` when it can be; it skips what was stored before an
 *   ack was lost.
 * - Lost and soundNotForwarded reports go to `report(entry)`.
 *
 * - Or `storeBatch({ dictationId, commits })`: every new event of one dictation in seq order, to
 *   write in ONE transaction together with the binding's own marker (then `marker.set` is not
 *   called; `marker.get` still is).
 *
 * Each pull is stored in order, then acked; a failure stops the round (nothing is acked past it)
 * and the next round sends the same events again.
 */
export class Committer {
  constructor({ admin, store, storeBatch, marker, report = () => {}, tenant, waitMs = 20_000 }) {
    if (!store && !storeBatch) throw new TypeError("store or storeBatch is required");
    this.admin = admin;
    this.store = store;
    this.storeBatch = storeBatch;
    this.marker = marker;
    this.report = report;
    this.tenant = tenant;
    this.waitMs = waitMs;
    this.running = false;
  }

  /** One round: pull, store in order, ack what was stored. Resolves with how many were stored. */
  async round() {
    const commits = await this.admin.pull({ tenant: this.tenant, waitMs: this.waitMs });
    if (this.storeBatch) return this.batchRound(commits);
    const acks = new Map();
    let stored = 0;
    try {
      for (const commit of commits) {
        if (commit.kind === "lost" || commit.kind === "soundNotForwarded") {
          await this.report(commit);
          continue;
        }
        const done = (await this.marker.get(commit.dictationId)) ?? 0;
        if (commit.seq > done) {
          await this.store(commit);
          await this.marker.set(commit.dictationId, commit.seq);
          stored += 1;
        }
        acks.set(commit.dictationId, commit.seq);
      }
    } finally {
      if (acks.size > 0) await this.admin.ack([...acks].map(([dictationId, seq]) => ({ dictationId, seq })));
    }
    return stored;
  }

  /** A round with `storeBatch`: one call per dictation, its new events in seq order. */
  async batchRound(commits) {
    const by = new Map();
    for (const commit of commits) {
      if (commit.kind === "lost" || commit.kind === "soundNotForwarded") {
        await this.report(commit);
        continue;
      }
      if (!by.has(commit.dictationId)) by.set(commit.dictationId, []);
      by.get(commit.dictationId).push(commit);
    }
    const acks = [];
    let stored = 0;
    try {
      for (const [dictationId, all] of by) {
        all.sort((a, b) => a.seq - b.seq);
        const done = (await this.marker.get(dictationId)) ?? 0;
        const fresh = all.filter((c) => c.seq > done);
        if (fresh.length > 0) {
          await this.storeBatch({ dictationId, commits: fresh });
          stored += fresh.length;
        }
        acks.push({ dictationId, seq: all.at(-1).seq });
      }
    } finally {
      if (acks.length > 0) await this.admin.ack(acks);
    }
    return stored;
  }

  /** Runs rounds until `stop()`; `onError` hears of a failed round, which is tried again. */
  async run({ onError = () => {}, pauseMs = 1_000 } = {}) {
    this.running = true;
    while (this.running) {
      try {
        await this.round();
      } catch (error) {
        onError(error);
        await new Promise((resolve) => setTimeout(resolve, pauseMs));
      }
    }
  }

  stop() {
    this.running = false;
  }
}
