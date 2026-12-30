// Every preset and the demo's config pass `shruti-server --check-config`. Needs SHRUTI_SERVER.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkDemo } from "../../../examples/demo/run.js";

const SERVER = process.env.SHRUTI_SERVER;
const skip = SERVER ? false : "SHRUTI_SERVER is not set";
const here = path.dirname(fileURLToPath(import.meta.url));
const presets = path.resolve(here, "..", "..", "..", "presets");
const ENV = {
  OHI_HOOK_TOKEN: "check-hook-token-0123456789",
  OHI_ADMIN_TOKEN: "check-admin-token-0123456789",
  OHI_SCRIBE_KEY: "check-key",
  OHI_OPENROUTER_KEY: "check-key",
};

function check(file) {
  const run = spawnSync(SERVER, ["--config", file, "--check-config"], {
    env: { ...process.env, ...ENV },
    encoding: "utf8",
  });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

// covers: REQ-OHI-BROWSER-017
test("presets/server.toml with each profile passes shruti-server --check-config", { skip }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ohi-presets-"));
  try {
    // The paths of a real server, here in a scratch folder: the check looks at the worker.
    const worker = path.join(dir, "hear-worker");
    writeFileSync(worker, "#!/bin/sh\nexit 0\n");
    chmodSync(worker, 0o755);
    const server = readFileSync(path.join(presets, "server.toml"), "utf8")
      .replaceAll("/opt/ohi/bin/hear-worker", worker)
      .replaceAll("/var/lib/ohi/", `${dir}/`);
    const profiles = readdirSync(path.join(presets, "profiles")).filter((f) => f.endsWith(".toml"));
    assert.deepEqual(profiles.sort(), ["conversation.toml", "dictation.toml", "hold-to-talk.toml"]);
    const all = profiles.map((f) => readFileSync(path.join(presets, "profiles", f), "utf8"));
    for (const [name, text] of [["server alone", ""], ...profiles.map((f, i) => [f, all[i]])]) {
      const file = path.join(dir, "ohi.toml");
      writeFileSync(file, `${server}\n${text}`);
      const checked = check(file);
      assert.equal(checked.status, 0, `${name}: ${checked.output}`);
    }
    const file = path.join(dir, "ohi.toml");
    writeFileSync(file, `${server}\n${all.join("\n")}`);
    const checked = check(file);
    assert.equal(checked.status, 0, `every profile: ${checked.output}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// covers: REQ-OHI-BROWSER-017
test("the demo's config passes shruti-server --check-config", { skip }, async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "ohi-demo-check-"));
  try {
    const checked = await checkDemo({ binary: SERVER, dataDir });
    assert.equal(checked.status, 0, checked.output);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
