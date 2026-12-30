// Runs the tests of every workspace package, bounded. No dependencies.
//
//   node tools/test.js          every *.test.js but the end-to-end ones
//   node tools/test.js --e2e    only the *.e2e.test.js files (they need SHRUTI_SERVER)
//   node tools/test.js --e2e --count   prints how many end-to-end files there are
//
// Each package's files run in one `node --test` process from the package's folder, one file at
// a time, with a heap limit, a limit per test and a limit on the whole process, so a test that
// hangs or grows cannot take the machine with it.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** The limits every test process runs with. */
export const LIMITS = {
  heapMb: 256,
  testTimeoutMs: 180_000,
  processTimeoutMs: Number(process.env.OHI_TEST_PROCESS_TIMEOUT_MS ?? 600_000),
};

const root = fileURLToPath(new URL("..", import.meta.url));
const isEndToEnd = (file) => file.endsWith(".e2e.test.js");
const shownPath = (from, path) => relative(from, path).split(sep).join("/");

/** The folders of the root package's workspaces (`npm/*`), plus `tools` for its own tests. */
function packageFolders() {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const folders = [];
  for (const pattern of manifest.workspaces ?? []) {
    if (!pattern.endsWith("/*")) {
      folders.push(join(root, pattern));
      continue;
    }
    const parent = join(root, pattern.slice(0, -2));
    if (!existsSync(parent)) continue;
    for (const entry of readdirSync(parent, { withFileTypes: true })) {
      const folder = join(parent, entry.name);
      if (entry.isDirectory() && existsSync(join(folder, "package.json"))) folders.push(folder);
    }
  }
  folders.push(join(root, "tools"));
  return folders.sort();
}

/** The test files under `folder/test`, relative to `folder`, with forward slashes. */
function testFiles(folder) {
  const found = [];
  const pending = [join(folder, "test")];
  while (pending.length > 0) {
    const current = pending.pop();
    if (!existsSync(current)) continue;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name === "node_modules") continue;
      const path = join(current, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.name.endsWith(".test.js")) found.push(shownPath(folder, path));
    }
  }
  return found.sort();
}

/** The groups to run: each package folder with its chosen files. */
function groups(endToEnd) {
  return packageFolders()
    .map((folder) => ({
      folder,
      files: testFiles(folder).filter((file) => isEndToEnd(file) === endToEnd),
    }))
    .filter(({ files }) => files.length > 0);
}

/** Runs one group; true when its tests pass. */
function runGroup({ folder, files }) {
  const shown = shownPath(root, folder);
  console.log(`\n== ${shown}: ${files.length} file${files.length === 1 ? "" : "s"}`);
  const args = [`--max-old-space-size=${LIMITS.heapMb}`, "--test", "--test-concurrency=1",
    `--test-timeout=${LIMITS.testTimeoutMs}`, ...files];
  const result = spawnSync(process.execPath, args,
    { cwd: folder, stdio: "inherit", timeout: LIMITS.processTimeoutMs, killSignal: "SIGKILL" });
  if (result.error?.code === "ETIMEDOUT") {
    console.error(`${shown}: stopped after ${LIMITS.processTimeoutMs} ms`);
    return false;
  }
  if (result.error) {
    console.error(`${shown}: ${result.error.message}`);
    return false;
  }
  return result.status === 0;
}

const endToEnd = process.argv.includes("--e2e");
const chosen = groups(endToEnd);
if (process.argv.includes("--count")) {
  console.log(chosen.reduce((sum, { files }) => sum + files.length, 0));
  process.exit(0);
}
if (chosen.length === 0) {
  console.log(endToEnd ? "No *.e2e.test.js files yet; nothing to run." : "No test files found.");
  process.exit(0);
}
if (endToEnd && !process.env.SHRUTI_SERVER) {
  console.log("SHRUTI_SERVER is not set: end-to-end tests that need the hub will skip.");
}
const failed = chosen.filter((group) => !runGroup(group));
if (failed.length > 0) {
  const names = failed.map(({ folder }) => shownPath(root, folder));
  console.error(`\nFailed: ${names.join(", ")}`);
  process.exit(1);
}
console.log("\nAll tests passed.");
