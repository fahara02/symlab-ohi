import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// index.js imports shruti-browser by package name; the parts tested here are plain, so they are
// read from the source without that import.
const source = readFileSync(new URL("../index.js", import.meta.url), "utf8").replace(/^import .*$/m, "").replace(/^export \{ micReadiness.*$/m, "");
const mod = await import(`data:text/javascript,${encodeURIComponent(source)}`);

test("every state has a message, a host may replace any, and listening says how long it was quiet", () => {
  for (const kind of ["connecting", "speaking", "editing", "viewing", "paused", "speakerElsewhere", "micElsewhere", "micFailed", "speakerGone", "replaced", "offline", "ended"]) {
    assert.ok(mod.describe({ kind }).text.length > 0, kind);
  }
  assert.equal(mod.describe({ kind: "offline", keptParts: 2 }, { offline: "Hors ligne" }).text, "Hors ligne");
  assert.equal(mod.describe({ kind: "speaking", heardAtMs: 1_000 }, mod.MESSAGES, 4_000).quietMs, 3_000);
});

test("the presets are cut policies shruti-browser accepts", async () => {
  const { checkCutPolicy } = await import("../../../../symlab-shruti/npm/shruti-browser/src/cut.js");
  for (const [name, policy] of Object.entries(mod.PRESETS)) assert.deepEqual(checkCutPolicy(policy), [], name);
});
