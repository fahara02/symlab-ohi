// The code panel of the front page is cut from the repository's own files at build time, so it
// shows what a binding really writes and cannot drift from it. Each hook names a file, the line
// it starts at, and the line whose bracketed block it ends with.

import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Where each hook's code is: `from` starts it, the block opened on the `block` line ends it. */
export const SNIPPETS = {
  identify: { file: "examples/binding.js", from: "identify:", block: "identify:",
    within: "hooksHandler({" },
  authorise: { file: "examples/binding.js", from: "authorise:", block: "authorise:",
    within: "hooksHandler({" },
  vocabulary: { file: "docs/host.md", from: "vocabulary: async ({ dictationId, traceparent })",
    block: "vocabulary: async ({ dictationId, traceparent })", within: "hooksHandler({" },
  commit: { file: "examples/binding.js", from: "const admin = new AdminClient",
    block: "new Committer({" },
  archive: { file: "examples/binding.js", from: "const sink = soundSink({",
    block: "const sink = soundSink({" },
};

/** How deep a line leaves the brackets, counting only outside strings and line comments. */
function depthChange(line) {
  let depth = 0;
  let quote = null;
  for (let at = 0; at < line.length; at += 1) {
    const letter = line[at];
    if (quote) {
      if (letter === "\\") at += 1;
      else if (letter === quote) quote = null;
      continue;
    }
    if (letter === "/" && line[at + 1] === "/") break;
    if (letter === "\"" || letter === "'" || letter === "`") quote = letter;
    else if ("({[".includes(letter)) depth += 1;
    else if (")}]".includes(letter)) depth -= 1;
  }
  return depth;
}

/** The index of the first line whose trimmed text starts with `anchor`, from `start`. */
function findLine(lines, anchor, start = 0) {
  for (let at = start; at < lines.length; at += 1) {
    if (lines[at].trim().startsWith(anchor)) return at;
  }
  return -1;
}

/**
 * Cuts one snippet out of `text`: { code, first, last } with 1-based line numbers, the code with
 * its common indentation taken off. Throws when an anchor is not found or a block never closes.
 */
export function cut(text, spec) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const first = findLine(lines, spec.from);
  if (first < 0) throw new Error(`${spec.file}: no line starts with "${spec.from}"`);
  const opens = findLine(lines, spec.block, first);
  if (opens < 0) throw new Error(`${spec.file}: no line starts with "${spec.block}"`);
  let depth = 0;
  let last = opens;
  for (; last < lines.length; last += 1) {
    depth += depthChange(lines[last]);
    if (depth <= 0) break;
  }
  if (last >= lines.length) {
    throw new Error(`${spec.file}: the block at "${spec.block}" never closes`);
  }
  const taken = lines.slice(first, last + 1);
  const indent = Math.min(...taken.filter((line) => line.trim())
    .map((line) => line.length - line.trimStart().length));
  const code = taken.map((line) => line.slice(indent)).join("\n");
  return { code, first: first + 1, last: last + 1 };
}

/** Every hook's snippet, read from the repository at `root`. */
export function readSnippets(root) {
  return Object.fromEntries(Object.entries(SNIPPETS).map(([hook, spec]) => {
    const text = readFileSync(join(root, spec.file), "utf8");
    return [hook, { ...spec, ...cut(text, spec) }];
  }));
}
