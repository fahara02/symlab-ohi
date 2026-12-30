// Tests of tools/check.js. The words used here are stand-ins; the real list stays in
// tools/forbidden.txt as digests. Addresses and drive paths are built from parts so this file
// passes the scan.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CODE_LINES_MAX, LINE_WIDTH_MAX, findingsInLine, nameBreaches, parseWords, sizeBreaches,
  traceBreaches, widthBreaches, wordMatcher,
} from "../check.js";

const matcher = wordMatcher(parseWords("# comment\n\nzebra\nquartz\n"));

test("a listed word is found whole, in any case, plain or plural", () => {
  assert.equal(findingsInLine("A Zebra ran", matcher).length, 1);
  assert.equal(findingsInLine("two zebras", matcher).length, 1);
  assert.equal(findingsInLine("quartzes and zebra", matcher).length, 2);
});

test("a listed word inside a longer word is not found", () => {
  assert.deepEqual(findingsInLine("zebrafish quartzite", matcher), []);
});

test("IPv4 literals fail, except loopback and every-interface", () => {
  const address = ["10", "1", "2", "3"].join(".");
  assert.equal(findingsInLine(`listen ${address}:80`, matcher).length, 1);
  assert.deepEqual(findingsInLine("listen 127.0.0.1:80 and 0.0.0.0:80", matcher), []);
});

test("version numbers and dotted words are not addresses", () => {
  assert.deepEqual(findingsInLine("1.1.0-rc.9 and 1.2.3.4.5 and 999.1.1.1", matcher), []);
});

test("Windows drive paths fail with either slash; URLs do not", () => {
  assert.equal(findingsInLine(`at ${"D" + ":/"}work`, matcher).length, 1);
  assert.equal(findingsInLine(`at ${"d" + ":\\"}work`, matcher).length, 1);
  assert.deepEqual(findingsInLine("see https://example.org/x and a: b", matcher), []);
});

test("file size counts code lines only and spares tests", () => {
  const code = "x();\n".repeat(CODE_LINES_MAX + 1);
  const quiet = "// note\n\n".repeat(CODE_LINES_MAX) + "x();\n";
  assert.equal(sizeBreaches([{ file: "npm/a/src/big.js", text: code }]).length, 1);
  assert.equal(sizeBreaches([{ file: "npm/a/src/quiet.js", text: quiet }]).length, 0);
  assert.equal(sizeBreaches([{ file: "npm/a/test/big.test.js", text: code }]).length, 0);
});

test("line width is counted in characters", () => {
  const wide = "é".repeat(LINE_WIDTH_MAX);
  assert.equal(widthBreaches([{ file: "a.js", text: wide }]).length, 0);
  assert.equal(widthBreaches([{ file: "a.js", text: `${wide}x` }]).length, 1);
});

test("vague module names fail, as files or folders", () => {
  const found = nameBreaches(["npm/a/src/utils.js", "npm/a/helpers/x.js", "npm/a/src/hooks.js"]);
  assert.equal(found.length, 2);
});

test("the trace wants every listed requirement covered and every covered one listed", () => {
  const list = "| Id | What |\n|---|---|\n| REQ-HOOK-001 | a |\n| REQ-HOOK-002 | b |\n";
  const tests = [{ file: "t.test.js", text: "// covers: REQ-HOOK-001, REQ-SINK-001\ntest();\n" }];
  const messages = traceBreaches(list, tests).map(({ message }) => message);
  assert.deepEqual(messages.sort(), [
    "REQ-HOOK-002 has no covering test",
    "covers REQ-SINK-001, which docs/requirements.md does not list",
  ]);
});

test("a missing requirements list fails the trace", () => {
  assert.equal(traceBreaches(null, []).length, 1);
});
