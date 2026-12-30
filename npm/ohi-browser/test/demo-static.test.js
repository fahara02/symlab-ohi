import { test } from "node:test";
import assert from "node:assert/strict";
import { fileFor, rewriteImports } from "../../../examples/demo/static.js";
import { demoConfig } from "../../../examples/demo/run.js";

// covers: REQ-OHI-BROWSER-018
test("the demo serves its page and the Symlab modules, with bare imports rewritten", async () => {
  const source =
    'import { a } from "@fhr-den/symlab-shruti-client";\n' +
    "import x from '@fhr-den/symlab-ison';\nconst m = import(\"@fhr-den/ohi-browser\");\n" +
    'import y from "@fhr-den/unknown";';
  assert.equal(
    rewriteImports(source),
    'import { a } from "/m/symlab-shruti-client/index.js";\n' +
      "import x from '/m/symlab-ison/dist/index.js';\n" +
      'const m = import("/m/ohi-browser/index.js");\n' +
      'import y from "@fhr-den/unknown";',
  );
  assert.match(await fileFor("/"), /page[\\/]index\.html$/);
  assert.match(await fileFor("/app.js?v=1"), /page[\\/]app\.js$/);
  assert.match(await fileFor("/m/symlab-shruti-browser/src/worker.js"), /worker\.js$/);
  assert.equal(await fileFor("/m/symlab-shruti-browser/package.json"), null);
  assert.equal(await fileFor("/m/other/index.js"), null);
  assert.equal(await fileFor("/../run.js"), null);
  assert.equal(await fileFor("/%2e%2e/run.js"), null);
});

// covers: REQ-OHI-BROWSER-018
test("the demo's config takes its ports and folders", async () => {
  const text = await demoConfig({ hubPort: 1, adminPort: 2, bindingPort: 3, dataDir: "/tmp/d" });
  assert.match(text, /address = "127\.0\.0\.1:1"/);
  assert.match(text, /listen = "127\.0\.0\.1:2"/);
  assert.match(text, /http:\/\/127\.0\.0\.1:3\/hooks\/identify/);
  assert.doesNotMatch(text, /:7700|:7710|:3000|"\.data\//);
});
