import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as host from "../index.js";

// covers: REQ-OHI-HOST-023
test("every export has its type in index.d.ts, and the package names it", async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
  const types = (await read("../index.d.ts")) + (await read("../types/pull.d.ts"));
  const declared = new Set(
    [...types.matchAll(/^export (?:declare )?(?:function|class|const) ([A-Za-z_]\w*)/gm)].map(
      (m) => m[1],
    ),
  );
  const missing = Object.keys(host).filter((name) => !declared.has(name));
  assert.deepEqual(missing, []);
  const extra = [...declared].filter((name) => !(name in host));
  assert.deepEqual(extra, [], "nothing typed that is not exported");
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.types, "./index.d.ts");
  assert.ok(pkg.files.includes("index.d.ts"));
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}), [], "Node.js built-ins only");
  assert.equal(pkg.peerDependenciesMeta["@fhr-den/symlab-shruti-nighantu"].optional, true);
});
