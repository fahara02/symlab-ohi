import { test } from "node:test";
import assert from "node:assert/strict";
import { hooksHandler, targetOf } from "../index.js";
import { HOOK_TOKEN, bearer, post, serve } from "./serve.js";

const auth = bearer(HOOK_TOKEN);
const TRACE = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";

function binding(overrides = {}) {
  return hooksHandler({
    token: HOOK_TOKEN,
    identify: async ({ token }) =>
      token === "ticket-1" ? { principal: "u1", onBehalfOf: "p1", tenant: "t1" } : null,
    authorise: async ({ tenant }) => (tenant === "t1" ? true : { allow: false, reason: "noRight" }),
    ...overrides,
  });
}

// covers: REQ-OHI-HOST-003
test("asks become typed targets; anything else is no target", () => {
  assert.deepEqual(targetOf({ kind: "open", profile: "notes", role: "speaker" }), {
    kind: "open",
    profile: "notes",
    role: "speaker",
  });
  assert.deepEqual(targetOf({ kind: "attach", dictationId: "d1", role: "viewer" }), {
    kind: "dictation",
    dictationId: "d1",
    role: "viewer",
    message: false,
  });
  assert.deepEqual(targetOf({ kind: "message", dictationId: "d1", role: "editor" }), {
    kind: "dictation",
    dictationId: "d1",
    role: "editor",
    message: true,
  });
  assert.equal(targetOf({ kind: "open", profile: "notes", role: "boss" }), null);
  assert.equal(targetOf({ kind: "open", profile: "", role: "speaker" }), null);
  assert.equal(targetOf({ kind: "launch", role: "speaker" }), null);
  assert.equal(targetOf(null), null);
});

// covers: REQ-OHI-HOST-001
test("the hub's token is checked before the body, also while rotating", async () => {
  assert.throws(() => hooksHandler({ identify() {}, authorise() {} }), /token/);
  assert.throws(() => hooksHandler({ identify() {}, authorise() {}, token: "short" }), /16/);
  let called = 0;
  const hooks = await serve(
    hooksHandler({
      token: [HOOK_TOKEN, "next-token-0123456789"],
      identify: async () => (called++, { principal: "u1" }),
      authorise: async () => true,
    }),
  );
  try {
    let r = await post(
      `${hooks.url}/hooks/identify`,
      "not json at all",
      bearer("wrong-token-0123456789"),
    );
    assert.deepEqual([r.status, (await r.json()).problem], [401, "token"]);
    r = await post(`${hooks.url}/hooks/identify`, { token: "x" }, {});
    assert.equal(r.status, 401);
    r = await post(`${hooks.url}/hooks/identify`, { token: "x" }, { authorization: HOOK_TOKEN });
    assert.equal(r.status, 401, "the Bearer scheme is required");
    assert.equal(called, 0);
    r = await post(`${hooks.url}/hooks/identify`, { token: "x" }, bearer("next-token-0123456789"));
    assert.equal(r.status, 200);
    const open = await serve(
      hooksHandler({ token: null, identify: async () => null, authorise: () => true }),
    );
    r = await post(`${open.url}/hooks/identify`, { token: "x" });
    assert.equal(r.status, 401, "null turns the check off; the binding said unknown");
    await open.close();
  } finally {
    await hooks.close();
  }
});

// covers: REQ-OHI-HOST-002
test("identify names a known ticket, refuses others, never passes a bad answer", async () => {
  const hooks = await serve(
    binding({
      identify: async ({ token: ticket, peer }) => {
        if (ticket === "ticket-1")
          return { principal: "u1", onBehalfOf: "p1", tenant: "t1", extra: 1 };
        if (ticket === "bare") return { principal: "u2", onBehalfOf: null };
        if (ticket === "bad") return { principal: "x".repeat(129) };
        if (ticket === "bad-tenant") return { principal: "u3", tenant: "a\u0007b" };
        return peer === "127.0.0.1:5" ? false : null;
      },
    }),
  );
  try {
    const call = (body) => post(`${hooks.url}/hooks/identify`, body, auth);
    let r = await call({ token: "ticket-1", peer: "127.0.0.1:5" });
    assert.deepEqual(
      [r.status, await r.json()],
      [200, { principal: "u1", onBehalfOf: "p1", tenant: "t1" }],
    );
    r = await call({ token: "bare" });
    assert.deepEqual(await r.json(), { principal: "u2" });
    r = await call({ token: "other", peer: "127.0.0.1:5" });
    assert.deepEqual([r.status, await r.json()], [401, { problem: "unknown" }]);
    r = await call({ token: "" });
    assert.equal(r.status, 401, "an empty ticket is unknown unasked");
    r = await call({ token: "bad" });
    assert.deepEqual([r.status, (await r.json()).problem], [500, "badAnswer"]);
    r = await call({ token: "bad-tenant" });
    assert.deepEqual([r.status, (await r.json()).path], [500, "tenant"]);
  } finally {
    await hooks.close();
  }
});

// covers: REQ-OHI-HOST-003
test("authorise gets the caller and a typed target; answers allow or a reason", async () => {
  const seen = [];
  const hooks = await serve(
    binding({
      authorise: async ({ principal, onBehalfOf, tenant, ask, target }) => {
        seen.push([{ principal, onBehalfOf, tenant }, target, ask]);
        if (target.kind === "open") return target.profile === "notes";
        if (target.dictationId === "odd") return { allow: false, reason: "has spaces" };
        return tenant === "t1" ? { allow: true } : { allow: false, reason: "consentWithdrawn" };
      },
    }),
  );
  try {
    const call = async (body) => (await post(`${hooks.url}/hooks/authorise`, body, auth)).json();
    assert.deepEqual(
      await call({
        principal: "u1",
        tenant: "t1",
        ask: { kind: "open", profile: "notes", role: "speaker" },
      }),
      { allow: true },
    );
    assert.deepEqual(
      await call({ principal: "u1", ask: { kind: "open", profile: "x", role: "speaker" } }),
      { allow: false },
    );
    assert.deepEqual(
      await call({
        principal: "u1",
        onBehalfOf: "p1",
        tenant: "t2",
        ask: { kind: "attach", dictationId: "d1", role: "editor" },
      }),
      { allow: false, reason: "consentWithdrawn" },
    );
    assert.deepEqual(
      await call({ principal: "u1", ask: { kind: "attach", dictationId: "odd", role: "viewer" } }),
      { allow: false },
      "a reason that does not fit is left off",
    );
    assert.deepEqual(await call({ principal: "u1", ask: { kind: "launch", role: "pilot" } }), {
      allow: false,
      reason: "unknownAsk",
    });
    assert.deepEqual(seen[2][0], { principal: "u1", onBehalfOf: "p1", tenant: "t2" });
    assert.deepEqual(seen[1][0], { principal: "u1", onBehalfOf: null, tenant: null });
    assert.deepEqual(
      seen[2][2],
      { kind: "attach", dictationId: "d1", role: "editor" },
      "the raw ask",
    );
    assert.equal(seen.length, 4, "an unknown ask never reaches the binding");
  } finally {
    await hooks.close();
  }
});

// covers: REQ-OHI-HOST-005
test("malformed requests are refused by name before any callback runs", async () => {
  let calls = 0;
  const count = async () => (calls++, true);
  const hooks = await serve(binding({ identify: count, authorise: count, vocabulary: count }));
  try {
    const call = (name, body, method = "POST") =>
      fetch(`${hooks.url}/hooks/${name}`, {
        method,
        headers: auth,
        body: method === "POST" ? body : undefined,
      });
    const cases = [
      ["identify", "{", 400, ""],
      ["identify", "[1]", 400, ""],
      ["identify", '{"token":5}', 400, "token"],
      ["identify", JSON.stringify({ token: "x".repeat(9000) }), 400, "token"],
      ["identify", JSON.stringify({ token: "t", peer: 7 }), 400, "peer"],
      ["authorise", JSON.stringify({ ask: {} }), 400, "principal"],
      ["authorise", JSON.stringify({ principal: "u", tenant: "", ask: {} }), 400, "tenant"],
      ["authorise", JSON.stringify({ principal: "u", ask: "open" }), 400, "ask"],
      ["vocabulary", JSON.stringify({ dictationId: 3 }), 400, "dictationId"],
      ["identify", JSON.stringify({ token: "x".repeat(20_000) }), 413, ""],
    ];
    for (const [name, body, status, path] of cases) {
      const r = await call(name, body);
      const answer = await r.json();
      assert.deepEqual([r.status, answer.path], [status, path], `${name} ${body.slice(0, 40)}`);
    }
    assert.equal((await call("identify", undefined, "GET")).status, 405);
    assert.equal((await call("nothing", "{}")).status, 404);
    assert.equal((await fetch(`${hooks.url}/other/identify`, { method: "POST" })).status, 404);
    assert.equal(calls, 0);
  } finally {
    await hooks.close();
  }
});

// covers: REQ-OHI-HOST-006
test("a callback that throws or runs past its deadline gets a safe no, and is told", async () => {
  const errors = [];
  const slow = (signal) =>
    new Promise((resolve) => signal.addEventListener("abort", () => resolve(true)));
  const hooks = await serve(
    binding({
      timeoutMs: 100,
      onError: (error, { hook }) => errors.push([hook, error.name]),
      identify: async ({ token, signal }) => {
        if (token === "slow") return slow(signal);
        throw new Error("store down");
      },
      authorise: async ({ target, signal }) => {
        if (target.dictationId === "slow") return slow(signal);
        throw new Error("store down");
      },
      vocabulary: async ({ dictationId, signal }) =>
        dictationId === "slow" ? slow(signal) : Promise.reject(new Error("x")),
    }),
  );
  try {
    const call = async (name, body) => {
      const r = await post(`${hooks.url}/hooks/${name}`, body, auth);
      return [r.status, await r.json()];
    };
    assert.deepEqual(await call("identify", { token: "boom" }), [
      503,
      { problem: "hostError", path: "" },
    ]);
    assert.deepEqual(await call("identify", { token: "slow" }), [
      503,
      { problem: "timeout", path: "" },
    ]);
    const ask = (dictationId) => ({
      principal: "u",
      ask: { kind: "attach", dictationId, role: "speaker" },
    });
    assert.deepEqual(await call("authorise", ask("boom")), [
      200,
      { allow: false, reason: "hostError" },
    ]);
    assert.deepEqual(await call("authorise", ask("slow")), [
      200,
      { allow: false, reason: "hostTimeout" },
    ]);
    assert.deepEqual((await call("vocabulary", { dictationId: "boom" }))[0], 503);
    assert.deepEqual((await call("vocabulary", { dictationId: "slow" }))[1].problem, "timeout");
    assert.deepEqual(
      errors.map(([hook]) => hook),
      ["identify", "identify", "authorise", "authorise", "vocabulary", "vocabulary"],
    );
    assert.equal(errors[1][1], "DeadlineError");
  } finally {
    await hooks.close();
  }
});

// covers: REQ-OHI-HOST-004
test("vocabulary answers terms ranked by prior and trimmed to the hub's rules", async () => {
  const hooks = await serve(
    binding({
      vocabulary: async ({ dictationId }) => {
        if (dictationId === "none") return null;
        if (dictationId === "bad") return { words: 3 };
        if (dictationId === "many") return Array.from({ length: 300 }, (_, i) => `term-${i}`);
        return {
          terms: [
            { id: "a", text: "Motijheel" },
            { id: "b", text: "turbine-7" },
            "motijheel",
            "",
            "x".repeat(65),
            "line\nbreak",
            { id: "c", text: "Gearbox", prior: 5 },
          ],
          priors: { b: 10 },
        };
      },
    }),
  );
  try {
    const call = async (dictationId) => {
      const r = await post(`${hooks.url}/hooks/vocabulary`, { dictationId }, auth);
      return [r.status, await r.json()];
    };
    assert.deepEqual(await call("d1"), [200, { words: ["turbine-7", "Gearbox", "Motijheel"] }]);
    assert.deepEqual(await call("none"), [200, { words: [] }]);
    assert.equal((await call("many"))[1].words.length, 200);
    assert.deepEqual(await call("bad"), [500, { problem: "badAnswer", path: "words" }]);
    const without = await serve(binding());
    assert.equal(
      (await post(`${without.url}/hooks/vocabulary`, { dictationId: "d" }, auth)).status,
      404,
    );
    await without.close();
  } finally {
    await hooks.close();
  }
});

// covers: REQ-OHI-HOST-007
test("the hub's traceparent reaches the callbacks; one that does not fit is dropped", async () => {
  const seen = [];
  const keep = (hook, ctx) => seen.push([hook, ctx.traceparent, ctx.trace?.sampled ?? null]);
  const hooks = await serve(
    binding({
      identify: async (ctx) => (keep("identify", ctx), { principal: "u" }),
      authorise: async (ctx) => (keep("authorise", ctx), true),
      vocabulary: async (ctx) => (keep("vocabulary", ctx), []),
    }),
  );
  try {
    const traced = { ...auth, traceparent: TRACE };
    await post(`${hooks.url}/hooks/vocabulary`, { dictationId: "d1" }, traced);
    await post(`${hooks.url}/hooks/identify`, { token: "t" }, traced);
    await post(
      `${hooks.url}/hooks/authorise`,
      { principal: "u", ask: { kind: "open", profile: "p", role: "speaker" } },
      traced,
    );
    const zero = "00-00000000000000000000000000000000-00f067aa0ba902b7-01";
    await post(
      `${hooks.url}/hooks/vocabulary`,
      { dictationId: "d1" },
      { ...auth, traceparent: zero },
    );
    await post(`${hooks.url}/hooks/vocabulary`, { dictationId: "d1" }, auth);
    assert.deepEqual(seen, [
      ["vocabulary", TRACE, true],
      ["identify", TRACE, true],
      ["authorise", TRACE, true],
      ["vocabulary", null, null],
      ["vocabulary", null, null],
    ]);
  } finally {
    await hooks.close();
  }
});

// covers: REQ-OHI-HOST-001
test("the handler works mounted by a router and after a JSON body parser", async () => {
  const handler = binding();
  const mounted = await serve((request, response) => {
    // As Express's app.use("/hooks", express.json(), handler): prefix taken off, body parsed.
    request.url = request.url.replace(/^\/hooks/, "");
    let raw = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      request.body = JSON.parse(raw);
      handler(request, response);
    });
  });
  try {
    const r = await post(`${mounted.url}/hooks/identify`, { token: "ticket-1" }, auth);
    assert.deepEqual([r.status, (await r.json()).principal], [200, "u1"]);
    const list = await post(`${mounted.url}/hooks/identify`, [1], auth);
    assert.equal(list.status, 400);
  } finally {
    await mounted.close();
  }
});
