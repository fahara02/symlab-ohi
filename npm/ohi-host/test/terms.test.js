import { test } from "node:test";
import assert from "node:assert/strict";
import * as nighantu from "@fhr-den/symlab-shruti-nighantu";
import {
  Committer,
  loadNighantu,
  memoryStore,
  mergePriors,
  priorOf,
  rankTerms,
  termMatcher,
  withPriors,
} from "../index.js";

const TERMS = [
  { id: "part-gearbox", text: "Gearbox" },
  { id: "unit-turbine", text: "Turbine-7" },
  { id: "place-motijheel", text: "Motijheel", aliases: ["মতিঝিল"] },
];

// covers: REQ-OHI-HOST-004
test("terms are ranked by the caller's priors, folded once each, and trimmed to the limit", () => {
  const tenant = { "part-gearbox": 3, "place-motijheel": 9 };
  const person = { "place-motijheel": 1, "unit-turbine": 5 };
  const priors = mergePriors(tenant, null, new Map(Object.entries(person)));
  assert.deepEqual(
    [...priors],
    [
      ["part-gearbox", 3],
      ["place-motijheel", 1],
      ["unit-turbine", 5],
    ],
  );
  assert.deepEqual(rankTerms(TERMS, { priors }), ["Turbine-7", "Gearbox", "Motijheel"]);
  assert.deepEqual(rankTerms(TERMS, { priors, limit: 2 }), ["Turbine-7", "Gearbox"]);
  assert.deepEqual(rankTerms(TERMS, { aliases: true }), [
    "Gearbox",
    "Turbine-7",
    "Motijheel",
    "মতিঝিল",
  ]);
  assert.deepEqual(rankTerms(["A", "a", " a ", "Ａ".normalize("NFC")], {}), ["A", "Ａ"]);
  assert.deepEqual(
    rankTerms([
      { text: "x", prior: 2 },
      { text: "y", prior: 7 },
    ]),
    ["y", "x"],
  );
  assert.deepEqual(rankTerms(null), []);
  assert.equal(
    rankTerms(
      Array.from({ length: 500 }, (_, i) => `w${i}`),
      { limit: 900 },
    ).length,
    200,
  );
  assert.deepEqual(
    [priorOf(-1), priorOf("12"), priorOf(2.9), priorOf(1e12)],
    [0, 12, 2, 4294967295],
  );
});

// covers: REQ-OHI-HOST-022
test("committed phrases are matched through Nighantu with the caller's priors", async () => {
  const loaded = await loadNighantu();
  assert.equal(typeof loaded.Lexicon, "function", "the optional peer is found when installed");
  let built = 0;
  const matcher = termMatcher({
    terms: async (who) => (built++, who.tenant === "t1" ? TERMS : []),
    priors: async (who) => (who.onBehalfOf === "p1" ? { "part-gearbox": 4 } : {}),
  });
  const phrase = (text, extra = {}) => ({
    dictationId: "d1",
    seq: 3,
    tenant: "t1",
    onBehalfOf: "p1",
    traceparent: null,
    event: { seq: 3, kind: "phrase", phrase: { part: 2, text, ...extra } },
  });
  const found = await matcher.match(phrase("the gearbx near turbin-7"));
  assert.deepEqual(
    found.proposals.map((p) => [p.heard, p.termId, p.kind]),
    [
      ["gearbx", "part-gearbox", "edit"],
      ["turbin-7", "unit-turbine", "edit"],
    ],
  );
  assert.deepEqual([found.part, found.phraseKey, found.seq], [2, "d1/2", 3]);
  assert.equal(await matcher.match(phrase("turbine 8")), null, "numbers are never matched loosely");
  const amounts = await matcher.match(phrase("Gearbox 500 mg"));
  assert.deepEqual(
    amounts.proposals[0].attached.map((a) => [a.text, a.kind]),
    [
      ["500", "number"],
      ["mg", "unit"],
    ],
  );
  assert.equal(await matcher.match(phrase("")), null);
  assert.equal(await matcher.match({ dictationId: "d", seq: 1, event: { kind: "paused" } }), null);
  assert.equal(built, 1, "one lexicon per caller, kept");
  await matcher.match({ ...phrase("gearbox"), tenant: "t2" });
  assert.equal(built, 2);
  matcher.forget();
  await matcher.match(phrase("gearbox"));
  assert.equal(built, 3);
  assert.deepEqual(
    withPriors(TERMS, { "unit-turbine": 8 }).map((t) => t.prior),
    [0, 8, 0],
  );
  assert.throws(() => termMatcher({}), /terms/);
});

// covers: REQ-OHI-HOST-022
test("the committer emits term proposals in its flow, with Nighantu given directly", async () => {
  const matcher = termMatcher({ nighantu, terms: () => TERMS, cacheSize: 1, cacheMs: 0 });
  const proposals = [];
  const committer = new Committer({
    admin: {
      pull: async () => [
        {
          dictationId: "d1",
          seq: 1,
          event: { seq: 1, kind: "phrase", phrase: { part: 0, text: "check the gear box" } },
        },
      ],
      ack: async () => {},
    },
    ...memoryStore(),
    terms: matcher,
    onTerms: (found) => proposals.push(...found.proposals.map((p) => p.termText)),
  });
  await committer.round();
  assert.deepEqual(proposals, ["Gearbox"]);
});
