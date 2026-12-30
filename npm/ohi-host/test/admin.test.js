import { test } from "node:test";
import assert from "node:assert/strict";
import { AdminClient, AdminRefused, AdminUnavailable, parseMetrics } from "../index.js";
import { ADMIN_TOKEN, serve } from "./serve.js";

/** A stand-in for Shruti's admin listener, recording each call, as docs/host-api.md writes it. */
function fakeAdmin() {
  const calls = [];
  let draining = false;
  let live = true;
  const handler = async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    const url = new URL(request.url, "http://hub.test");
    calls.push([request.method, url.pathname + url.search, body]);
    const answer = (status, value, headers = {}) => {
      const text = value === undefined ? "" : JSON.stringify(value);
      response.writeHead(status, { "content-type": "application/json", ...headers });
      response.end(text);
    };
    if (url.pathname === "/healthz") return answer(200);
    if (url.pathname === "/readyz") return answer(draining ? 503 : 200);
    if (url.pathname === "/metrics") {
      if (request.headers.authorization !== "Bearer metrics-token-0123456789") return answer(403);
      response.writeHead(200, { "content-type": "text/plain" });
      return response.end(
        [
          "# TYPE shruti_alerts_total counter",
          'shruti_alerts_total{budget="P6",site="north-1"} 2',
          'shruti_alerts_total{budget="P7",site="north-1"} 1',
          "shruti_sound_sent_ms_total 125000",
          'shruti_hearings_total{recogniser="scribe",outcome="answered"} 7 1798400000000',
        ].join("\n"),
      );
    }
    if (request.headers.authorization !== `Bearer ${ADMIN_TOKEN}`) return answer(401);
    const route = `${request.method} ${url.pathname}`;
    if (route === "POST /v1/admin/dictations") {
      if (draining)
        return answer(
          503,
          { problem: "draining", path: "", retryAfterMs: 1000 },
          { "retry-after": "1" },
        );
      if (body.profile === "nope")
        return answer(400, { problem: "unknown profile", path: "profile" });
      return answer(201, { dictationId: "d-new" });
    }
    if (route === "GET /v1/admin/dictations")
      return answer(200, { dictations: [{ dictationId: "d1" }] });
    if (route === "POST /v1/admin/dictations/d%201/end") return answer(204);
    if (route === "POST /v1/admin/dictations/gone/end")
      return answer(404, { problem: "unknown", path: "" });
    if (route === "POST /v1/admin/grants" || route === "DELETE /v1/admin/grants")
      return answer(204);
    if (route === "GET /v1/admin/commits")
      return answer(200, { commits: [{ kind: "alert", budget: "P6" }] });
    if (route === "POST /v1/admin/commits/ack") return answer(204);
    if (route === "POST /v1/admin/live") return ((live = body.on), answer(200, { on: live }));
    if (route === "GET /v1/admin/live") return answer(200, { on: live });
    if (route === "POST /v1/admin/drain")
      return ((draining = true), answer(202, { draining: true, graceMs: body.graceMs ?? null }));
    if (route === "POST /v1/admin/duplicates") return answer(204);
    if (route === "GET /v1/admin/broken") return answer(500, undefined);
    return answer(404, { problem: "not found", path: url.pathname });
  };
  return { handler, calls };
}

// covers: REQ-OHI-HOST-019
test("the admin client covers every endpoint of the admin listener", async () => {
  const fake = fakeAdmin();
  const hub = await serve(fake.handler);
  const admin = new AdminClient({ url: `${hub.url}/`, token: ADMIN_TOKEN });
  try {
    const target = { onBehalfOf: "p1", tenant: "t1" };
    assert.equal(await admin.open("meeting-12", target, "notes"), "d-new");
    assert.equal(await admin.open(null, target, "notes"), "d-new");
    assert.deepEqual(await admin.dictations(target), [{ dictationId: "d1" }]);
    await admin.dictations();
    await admin.end("d 1", "closed");
    await admin.grant({ dictationId: "d1", person: "p2", roles: ["editor"], untilMs: 5 });
    await admin.revoke({ dictationId: "d1", person: "p2" }, "consentWithdrawn");
    assert.deepEqual(await admin.pull({ tenant: "t1", max: 50, waitMs: 0 }), [
      { kind: "alert", budget: "P6" },
    ]);
    await admin.ack([{ dictationId: "d1", seq: 4 }]);
    await admin.ack([]);
    assert.equal(await admin.live(false), false);
    assert.equal(await admin.liveState(), false);
    await admin.duplicates({ refused: 2 });
    assert.deepEqual(await admin.drain({ graceMs: 15000 }), { draining: true, graceMs: 15000 });
    assert.deepEqual(
      fake.calls.map(([m, p, b]) => [m, p, b]),
      [
        [
          "POST",
          "/v1/admin/dictations",
          { profile: "notes", onBehalfOf: "p1", tenant: "t1", label: "meeting-12" },
        ],
        ["POST", "/v1/admin/dictations", { profile: "notes", onBehalfOf: "p1", tenant: "t1" }],
        ["GET", "/v1/admin/dictations?onBehalfOf=p1&tenant=t1", null],
        ["GET", "/v1/admin/dictations", null],
        ["POST", "/v1/admin/dictations/d%201/end", { reason: "closed" }],
        [
          "POST",
          "/v1/admin/grants",
          { dictationId: "d1", person: "p2", roles: ["editor"], untilMs: 5 },
        ],
        [
          "DELETE",
          "/v1/admin/grants",
          { dictationId: "d1", person: "p2", reason: "consentWithdrawn" },
        ],
        ["GET", "/v1/admin/commits?max=50&waitMs=0&tenant=t1", null],
        ["POST", "/v1/admin/commits/ack", { acks: [{ dictationId: "d1", seq: 4 }] }],
        ["POST", "/v1/admin/live", { on: false }],
        ["GET", "/v1/admin/live", null],
        ["POST", "/v1/admin/duplicates", { refused: 2, passed: 0 }],
        ["POST", "/v1/admin/drain", { graceMs: 15000 }],
      ],
    );
  } finally {
    await hub.close();
  }
});

// covers: REQ-OHI-HOST-019
test("refusals are typed: refused is final, unavailable is worth sending again", async () => {
  const fake = fakeAdmin();
  const hub = await serve(fake.handler);
  const admin = new AdminClient({ url: hub.url, token: ADMIN_TOKEN, timeoutMs: 2000 });
  try {
    const refused = await admin.open(null, {}, "nope").catch((e) => e);
    assert.ok(refused instanceof AdminRefused);
    assert.deepEqual(
      [refused.kind, refused.status, refused.path, refused.retryable],
      ["refused", 400, "profile", false],
    );
    const unknown = await admin.end("gone").catch((e) => e);
    assert.equal(unknown.kind, "refused");
    const wrong = new AdminClient({ url: hub.url, token: "another-token-0123456789" });
    assert.equal((await wrong.liveState().catch((e) => e)).status, 401);
    const broken = await admin.call("GET", "/v1/admin/broken").catch((e) => e);
    assert.ok(broken instanceof AdminUnavailable);
    await admin.drain();
    const draining = await admin.open(null, {}, "notes").catch((e) => e);
    assert.ok(draining instanceof AdminUnavailable);
    assert.deepEqual(
      [draining.draining, draining.retryAfterMs, draining.retryable],
      [true, 1000, true],
    );
    await hub.close();
    const gone = await admin.liveState().catch((e) => e);
    assert.deepEqual([gone.kind, gone.status], ["unavailable", 0]);
  } finally {
    await hub.close();
  }
  assert.throws(() => new AdminClient({ url: "hub", token: ADMIN_TOKEN }), /url/);
  assert.throws(() => new AdminClient({ url: "http://127.0.0.1:1", token: "short" }), /token/);
  assert.rejects(
    new AdminClient({ url: "http://127.0.0.1:1", token: ADMIN_TOKEN }).end(""),
    /dictation id/,
  );
  assert.rejects(
    new AdminClient({ url: "http://127.0.0.1:1", token: ADMIN_TOKEN }).live("no"),
    /true or false/,
  );
});

// covers: REQ-OHI-HOST-020
test("health, readiness and metrics; spend is read from the series", async () => {
  const fake = fakeAdmin();
  const hub = await serve(fake.handler);
  const admin = new AdminClient({
    url: hub.url,
    token: ADMIN_TOKEN,
    healthUrl: hub.url,
    metricsToken: "metrics-token-0123456789",
  });
  try {
    assert.equal(await admin.healthz(), true);
    assert.equal(await admin.readyz(), true);
    const metrics = await admin.metrics();
    assert.equal(metrics.get("shruti_alerts_total"), 3);
    assert.equal(metrics.get("shruti_alerts_total", { budget: "P6" }), 2);
    assert.equal(metrics.get("shruti_sound_sent_ms_total"), 125000);
    assert.equal(metrics.get("shruti_hearings_total", { recogniser: "scribe" }), 7);
    await admin.drain();
    assert.equal(await admin.readyz(), false, "503 while draining");
    const without = new AdminClient({ url: hub.url, token: ADMIN_TOKEN, healthUrl: hub.url });
    assert.equal((await without.metrics().catch((e) => e)).status, 403);
    await assert.rejects(
      new AdminClient({ url: hub.url, token: ADMIN_TOKEN }).readyz(),
      /healthUrl/,
    );
  } finally {
    await hub.close();
  }
  const parsed = parseMetrics('a{x="q\\"t"} 1\nbad line\n# c\nb 2.5\n');
  assert.deepEqual(parsed.samples, [
    { name: "a", labels: { x: 'q"t' }, value: 1 },
    { name: "b", labels: {}, value: 2.5 },
  ]);
});
