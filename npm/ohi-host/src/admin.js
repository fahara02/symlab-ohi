// The host's calls to Ohi's server: every endpoint of Shruti's admin listener (dictations,
// grants, the committer's pull and ack, the live kill switch, drain, the duplicates report), and
// the health, readiness and metrics of its main or metrics listener. Each call has a deadline;
// every failure is an AdminError that says whether to try again and when.

/** A failed admin call: `status` (0 when the hub was not reached), `problem`, `path`. */
export class AdminError extends Error {
  constructor(status, body, { retryAfterMs = null, cause } = {}) {
    const problem = typeof body?.problem === "string" ? body.problem : null;
    super(
      status === 0
        ? `admin call failed: ${cause?.message ?? "unreachable"}`
        : `admin call answered ${status}${problem ? ` (${problem})` : ""}`,
      { cause },
    );
    this.name = "AdminError";
    this.status = status;
    this.body = body;
    this.problem = problem;
    this.path = typeof body?.path === "string" ? body.path : null;
    this.retryAfterMs =
      retryAfterMs ?? (Number.isSafeInteger(body?.retryAfterMs) ? body.retryAfterMs : null);
  }

  /**
   * `"unavailable"`: worth sending again (unreachable, a timeout, a 5xx, 429, draining);
   * `"refused"`: the hub said no, and the same call will be refused again.
   */
  get kind() {
    return this.status === 0 || this.status >= 500 || this.status === 429
      ? "unavailable"
      : "refused";
  }

  /** The hub is draining: try again after `retryAfterMs`. */
  get draining() {
    return this.status === 503 && this.problem === "draining";
  }

  /** Worth sending again. */
  get retryable() {
    return this.kind === "unavailable";
  }
}

/** The hub said no: final for this call (400, 401, 403, 404, 409). */
export class AdminRefused extends AdminError {
  constructor(...args) {
    super(...args);
    this.name = "AdminRefused";
  }
}

/** The hub could not answer now: send the same call again later (see `retryAfterMs`). */
export class AdminUnavailable extends AdminError {
  constructor(...args) {
    super(...args);
    this.name = "AdminUnavailable";
  }
}

/** The typed error for a status: AdminUnavailable or AdminRefused. */
export function adminError(status, body, options) {
  const unavailable = status === 0 || status >= 500 || status === 429;
  return new (unavailable ? AdminUnavailable : AdminRefused)(status, body, options);
}

const retryAfter = (response) => {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : null;
};

const id = (dictationId) => {
  if (typeof dictationId !== "string" || dictationId === "") {
    throw new TypeError("a dictation id is required");
  }
  return encodeURIComponent(dictationId);
};

export class AdminClient {
  /**
   * `url`: the admin listener; `token`: its admin token. `healthUrl`: where `/healthz`,
   * `/readyz` and `/metrics` are served (the `metrics_address` listener, or the main listener
   * with `metricsToken`, a token whose roles include `metrics`). `timeoutMs`: each call's
   * deadline (10 s; a pull adds its `waitMs`).
   */
  constructor({ url, token, healthUrl, metricsToken, timeoutMs = 10_000, fetch: fetchImpl }) {
    if (typeof url !== "string" || !/^https?:\/\//.test(url)) {
      throw new TypeError("url: expected the admin listener's http(s) address");
    }
    if (typeof token !== "string" || token.length < 16) {
      throw new TypeError("token: expected the admin token (at least 16 characters)");
    }
    this.base = url.replace(/\/$/, "");
    this.token = token;
    this.healthBase = healthUrl ? healthUrl.replace(/\/$/, "") : null;
    this.metricsToken = metricsToken ?? null;
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl ?? globalThis.fetch;
  }

  /** One admin call; resolves with the JSON answer (null for an empty one). */
  async call(method, path, body, { timeoutMs = this.timeoutMs, signal } = {}) {
    const headers = { authorization: `Bearer ${this.token}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    const text = await this.send(
      `${this.base}${path}`,
      {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      timeoutMs,
      signal,
    );
    return text.json;
  }

  async send(url, init, timeoutMs, signal) {
    const signals = [AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])];
    let response;
    try {
      response = await this.fetch(url, { ...init, signal: AbortSignal.any(signals) });
    } catch (cause) {
      throw adminError(0, null, { cause });
    }
    const raw = await response.text();
    let json = null;
    if (raw) {
      try {
        json = JSON.parse(raw);
      } catch {
        json = response.ok ? raw : { problem: raw.slice(0, 200) };
      }
    }
    if (!response.ok) {
      throw adminError(response.status, json, { retryAfterMs: retryAfter(response) });
    }
    return { status: response.status, json, raw };
  }

  /**
   * Opens a dictation with no session; resolves with its id. `dictation`: the host's label for
   * it (up to 128 characters, or null); `target`: `{ onBehalfOf, tenant }`, whom it is for;
   * `profile`: the profile's name.
   */
  async open(dictation, target, profile) {
    const body = { profile, onBehalfOf: target?.onBehalfOf, tenant: target?.tenant };
    if (dictation !== undefined && dictation !== null) body.label = dictation;
    const { dictationId } = await this.call("POST", "/v1/admin/dictations", body);
    return dictationId;
  }

  /** The dictations held, for a target `{ onBehalfOf?, tenant? }` (every one without). */
  async dictations(target = {}) {
    const query = new URLSearchParams();
    if (target.onBehalfOf) query.set("onBehalfOf", target.onBehalfOf);
    if (target.tenant) query.set("tenant", target.tenant);
    const answer = await this.call("GET", `/v1/admin/dictations${query.size ? `?${query}` : ""}`);
    return answer?.dictations ?? [];
  }

  /** Ends a dictation; its sessions close as revoked with the reason. */
  async end(dictationId, reason) {
    await this.call(
      "POST",
      `/v1/admin/dictations/${id(dictationId)}/end`,
      reason ? { reason } : {},
    );
  }

  /** Lets a person have roles on one dictation, until `untilMs` when given. */
  async grant({ dictationId, person, roles, untilMs }) {
    await this.call("POST", "/v1/admin/grants", { dictationId, person, roles, untilMs });
  }

  /**
   * Takes a grant back: the person's sessions there end at once, closed as revoked with the
   * reason (up to 64 letters, digits, `-` or `_`).
   */
  async revoke({ dictationId, person }, reason) {
    await this.call("DELETE", "/v1/admin/grants", { dictationId, person, reason });
  }

  /** The committed events not yet acked, and the reports (each once). */
  async pull({ tenant, max = 200, waitMs = 20_000, signal } = {}) {
    const query = new URLSearchParams({ max: String(max), waitMs: String(waitMs) });
    if (tenant) query.set("tenant", tenant);
    const answer = await this.call("GET", `/v1/admin/commits?${query}`, undefined, {
      timeoutMs: this.timeoutMs + waitMs,
      signal,
    });
    return Array.isArray(answer?.commits) ? answer.commits : [];
  }

  /** Acks `[{ dictationId, seq }]`: idempotent; an ack below the current one changes nothing. */
  async ack(acks) {
    if (acks.length > 0) await this.call("POST", "/v1/admin/commits/ack", { acks });
  }

  /** The live pass's kill switch: `live(false)` stops live words for everyone at once. */
  async live(on) {
    if (typeof on !== "boolean") throw new TypeError("live(on): expected true or false");
    return (await this.call("POST", "/v1/admin/live", { on }))?.on;
  }

  /** Whether the live pass is on. */
  async liveState() {
    return (await this.call("GET", "/v1/admin/live"))?.on;
  }

  /** Drains the hub before a stop, as SIGTERM: `{ draining, graceMs }`. */
  drain({ graceMs } = {}) {
    return this.call("POST", "/v1/admin/drain", graceMs === undefined ? {} : { graceMs });
  }

  /** Reports the committer's duplicates since its last report (P7). */
  async duplicates({ refused = 0, passed = 0 }) {
    await this.call("POST", "/v1/admin/duplicates", { refused, passed });
  }

  async health(path, token) {
    if (!this.healthBase) throw new TypeError("healthUrl is required for health and metrics");
    const headers = token ? { authorization: `Bearer ${token}` } : {};
    try {
      return await this.send(
        `${this.healthBase}${path}`,
        { method: "GET", headers },
        this.timeoutMs,
      );
    } catch (error) {
      if (error.status === 503 && path !== "/metrics") return { status: 503 };
      throw error;
    }
  }

  /** True while the process answers. */
  async healthz() {
    return (await this.health("/healthz")).status === 200;
  }

  /** True when ready for new sessions; false while it drains or a journal write failed. */
  async readyz() {
    return (await this.health("/readyz")).status === 200;
  }

  /** The Prometheus exposition, parsed: see `parseMetrics`. */
  async metrics() {
    const { raw } = await this.health("/metrics", this.metricsToken);
    return parseMetrics(raw ?? "");
  }
}

const SAMPLE = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{(.*)\})?\s+(\S+)(\s+\d+)?$/;
const LABEL = /([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"/g;

/**
 * The Prometheus text format, read: `{ samples: [{ name, labels, value }], get(name, labels?) }`.
 * `get` sums the samples of a name whose labels include the ones given. Spend and budgets
 * (seconds sent to each recogniser, alerts by budget) are read this way: Shruti serves them as
 * series, not as an admin endpoint.
 */
export function parseMetrics(text) {
  const samples = [];
  for (const line of text.split("\n")) {
    if (line === "" || line.startsWith("#")) continue;
    const found = SAMPLE.exec(line.trim());
    if (!found) continue;
    const value =
      found[4] === "+Inf" ? Infinity : found[4] === "-Inf" ? -Infinity : Number(found[4]);
    if (Number.isNaN(value) && found[4] !== "NaN") continue;
    const labels = {};
    for (const [, key, value] of (found[3] ?? "").matchAll(LABEL)) {
      labels[key] = value.replace(/\\(.)/g, (_, c) => (c === "n" ? "\n" : c));
    }
    samples.push({ name: found[1], labels, value });
  }
  const get = (name, want = {}) =>
    samples
      .filter((s) => s.name === name && Object.entries(want).every(([k, v]) => s.labels[k] === v))
      .reduce((sum, s) => sum + s.value, 0);
  return { samples, get };
}
