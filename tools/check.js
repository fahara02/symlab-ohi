// Ohi's own source checks, the counterpart of Shruti's `cargo xtask check`. No dependencies.
//
//   node tools/check.js               every rule
//   node tools/check.js --words-only  only the scan for forbidden words, addresses and paths
//
// Rules: file size, line width, module names, the requirement trace, and the scan of the tree
// and of every commit message for the words in tools/forbidden.txt, IPv4 addresses and Windows
// drive paths. Prints one line per rule and every breach under it; exits 1 when any rule fails.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The most lines of code a source file may hold; blank and comment-only lines not counted. */
export const CODE_LINES_MAX = 450;
/** The widest line a source file may hold, in characters. */
export const LINE_WIDTH_MAX = 100;
/** Module names that say nothing about what a module does. */
export const BANNED_NAMES = ["utils", "helpers", "common", "manager"];
/** The two IPv4 literals that name no machine: loopback and "every interface". */
export const ADDRESSES_ALLOWED = ["127.0.0.1", "0.0.0.0"];

const REQUIREMENTS_PATH = "docs/requirements.md";
const WORDS_PATH = "tools/forbidden.txt";
const SOURCE_EXTENSIONS = [".js", ".mjs", ".cjs", ".ts", ".mts", ".cts"];
// Tool caches a build box may leave beside the tree (Rust, a local Node) are not the tree.
const SKIPPED_FOLDERS = new Set([".git", "node_modules", ".cargo", "target"]);
const REQUIREMENT_ID = /REQ-[A-Z0-9]+(?:-[A-Z0-9]+)*-\d{3}/g;
const LISTED_ROW = /^\s*(?:[|#*-]+\s*)+\**`?(REQ-[A-Z0-9]+(?:-[A-Z0-9]+)*-\d{3})\b/;
const COVERS_LINE = /^\s*\/\/\s*covers:\s*(.*)$/;

/** One broken rule at one place. `line` is 0 when the breach is about the whole file. */
function breach(where, line, message) {
  return { where, line, message };
}

// ---------------------------------------------------------------------------------- files

/** Every file of the tree, as paths relative to `root` with forward slashes. */
export function listFiles(root) {
  const fromGit = gitFiles(root);
  const files = fromGit ?? walk(root, root);
  return files.filter((file) => !file.split("/").some((part) => SKIPPED_FOLDERS.has(part)))
    .filter((file) => existsSync(join(root, file)) && statSync(join(root, file)).isFile())
    .sort();
}

/** How git is run: its output as text, its errors kept out of the report. */
const GIT_OPTIONS = {
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
  stdio: ["ignore", "pipe", "ignore"],
};

/** The tracked files and the untracked ones git does not ignore; null outside a repository. */
function gitFiles(root) {
  try {
    const args = ["ls-files", "-z", "--cached", "--others", "--exclude-standard"];
    const out = execFileSync("git", args, { cwd: root, ...GIT_OPTIONS });
    return [...new Set(out.split("\0").filter(Boolean))];
  } catch {
    return null;
  }
}

/** Every file under `folder`, for a tree that is not a git repository. Iterative, no recursion. */
function walk(root, folder) {
  const found = [];
  const pending = [folder];
  while (pending.length > 0) {
    const current = pending.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (SKIPPED_FOLDERS.has(entry.name)) continue;
      const path = join(current, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile()) found.push(relative(root, path).split(sep).join("/"));
    }
  }
  return found;
}

/** The text of a file, or null when it looks binary (a zero byte in its first 8 KiB). */
function readText(root, file) {
  const bytes = readFileSync(join(root, file));
  if (bytes.subarray(0, 8192).includes(0)) return null;
  return bytes.toString("utf8");
}

const linesOf = (text) => text.split(/\r?\n/);
const isSource = (file) => SOURCE_EXTENSIONS.some((extension) => file.endsWith(extension));
const isTest = (file) => /\.test\.[cm]?[jt]s$/.test(file) || file.split("/").includes("test");

// ------------------------------------------------------------------------------ code rules

/** A line that is blank or only a comment. */
function isQuietLine(line) {
  const trimmed = line.trim();
  return trimmed === "" || /^(\/\/|\/\*|\*)/.test(trimmed);
}

/** File size: a source file that is not a test holds at most CODE_LINES_MAX lines of code. */
export function sizeBreaches(sources) {
  return sources.filter(({ file }) => !isTest(file)).flatMap(({ file, text }) => {
    const count = linesOf(text).filter((line) => !isQuietLine(line)).length;
    if (count <= CODE_LINES_MAX) return [];
    return [breach(file, 0, `${count} lines of code; at most ${CODE_LINES_MAX}`)];
  });
}

/** Line width: no line of a source file is wider than LINE_WIDTH_MAX characters. */
export function widthBreaches(sources) {
  return sources.flatMap(({ file, text }) => linesOf(text).flatMap((line, index) => {
    const width = [...line].length;
    if (width <= LINE_WIDTH_MAX) return [];
    return [breach(file, index + 1, `${width} characters; at most ${LINE_WIDTH_MAX}`)];
  }));
}

/** Names: no source file or folder of one is named utils, helpers, common or manager. */
export function nameBreaches(files) {
  const named = new Map();
  for (const file of files.filter(isSource)) {
    const parts = file.split("/");
    const stem = parts[parts.length - 1].replace(/\.[^.]*$/, "").replace(/\.test$/, "");
    for (const name of [...parts.slice(0, -1), stem]) {
      if (BANNED_NAMES.includes(name.toLowerCase()) && !named.has(name + file)) {
        named.set(name + file, breach(file, 0, `module \`${name}\`: name it after what it does`));
      }
    }
  }
  return [...named.values()];
}

// ------------------------------------------------------------------------ requirement trace

/** The ids that start a row, item or heading of the requirements list, and those listed twice. */
export function listedRequirements(text) {
  const listed = new Set();
  const twice = new Set();
  for (const line of linesOf(text)) {
    const id = LISTED_ROW.exec(line)?.[1];
    if (!id) continue;
    if (listed.has(id)) twice.add(id);
    listed.add(id);
  }
  return { listed, twice };
}

/** Every `// covers: REQ-…` line of the tests, with where it is. */
export function coverageLines(tests) {
  return tests.flatMap(({ file, text }) => linesOf(text).flatMap((line, index) => {
    const named = COVERS_LINE.exec(line)?.[1];
    if (named === undefined) return [];
    return [{ file, line: index + 1, ids: named.match(REQUIREMENT_ID) ?? [] }];
  }));
}

/** Requirements: every listed requirement is covered, and every covered one is listed. */
export function traceBreaches(listText, tests) {
  if (listText === null) {
    return [breach(REQUIREMENTS_PATH, 0, "missing: list the requirements the tests cover")];
  }
  const { listed, twice } = listedRequirements(listText);
  const coverage = coverageLines(tests);
  const covered = new Set(coverage.flatMap(({ ids }) => ids));
  const found = [...twice].map((id) => breach(REQUIREMENTS_PATH, 0, `${id} is listed twice`));
  for (const id of [...listed].sort()) {
    if (!covered.has(id)) found.push(breach(REQUIREMENTS_PATH, 0, `${id} has no covering test`));
  }
  for (const { file, line, ids } of coverage) {
    if (ids.length === 0) found.push(breach(file, line, "a covers: line names no requirement"));
    for (const id of ids.filter((named) => !listed.has(named))) {
      found.push(breach(file, line, `covers ${id}, which ${REQUIREMENTS_PATH} does not list`));
    }
  }
  return found;
}

// --------------------------------------------------------------------------- words scan

/** The words of tools/forbidden.txt: one per line; blank lines and `#` comments skipped. */
export function parseWords(text) {
  return linesOf(text).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
}

/** The SHA-256 of a word, lower-cased: how tools/forbidden.txt keeps the words unwritten. */
export function wordDigest(word) {
  return createHash("sha256").update(word.toLowerCase()).digest("hex");
}

/**
 * A matcher of the words, case-insensitive, whole words, plain or with -s/-es. Each entry is a
 * word's digest (64 hex digits, as tools/forbidden.txt holds them) or a plain word.
 */
export function wordMatcher(entries) {
  if (entries.length === 0) return null;
  const digests = new Set(entries.map((entry) =>
    /^[0-9a-f]{64}$/.test(entry) ? entry : wordDigest(entry)));
  return { digests };
}

/** Whether a word, or its stem without -s or -es, is one of the matcher's. */
function isForbidden(word, matcher) {
  const lower = word.toLowerCase();
  const stems = [lower, lower.replace(/s$/, ""), lower.replace(/es$/, "")];
  return stems.some((stem) => stem && matcher.digests.has(wordDigest(stem)));
}

const IPV4 = /(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w]|\.\d)/g;
const DRIVE_PATH = /(?<![\w])[A-Za-z]:[\\/]/g;

/** What one line holds that it must not: forbidden words, IPv4 literals, drive paths. */
export function findingsInLine(line, matcher) {
  const found = [];
  for (const [word] of matcher ? line.matchAll(/[A-Za-z]+/g) : []) {
    if (isForbidden(word, matcher)) found.push(`forbidden word "${word}"`);
  }
  for (const [address] of line.matchAll(IPV4)) {
    const octets = address.split(".").map(Number);
    if (octets.every((octet) => octet <= 255) && !ADDRESSES_ALLOWED.includes(address)) {
      found.push(`IPv4 address ${address}: only ${ADDRESSES_ALLOWED.join(" and ")} may appear`);
    }
  }
  for (const match of line.matchAll(DRIVE_PATH)) {
    found.push(`Windows drive path "${match[0]}": use a relative or neutral path`);
  }
  return found;
}

/** Every finding in a text, as breaches at `where` and the line it is on. */
export function scanText(where, text, matcher) {
  return linesOf(text).flatMap((line, index) =>
    findingsInLine(line, matcher).map((message) => breach(where, index + 1, message)));
}

/** The scan over every text file of the tree but tools/forbidden.txt. */
function treeFindings(root, files, matcher) {
  return files.filter((file) => file !== WORDS_PATH).flatMap((file) => {
    const text = readText(root, file);
    return text === null ? [] : scanText(file, text, matcher);
  });
}

/** Every commit reachable from HEAD, back to the root commit, as { id, message }. */
export function commitMessages(root) {
  let out;
  try {
    const args = ["log", "--format=%H%n%B%x00", "HEAD"];
    out = execFileSync("git", args, { cwd: root, ...GIT_OPTIONS });
  } catch {
    return null;
  }
  return out.split("\0").map((entry) => entry.replace(/^\s+/, "")).filter(Boolean).map((entry) => {
    const newline = entry.indexOf("\n");
    const id = newline < 0 ? entry : entry.slice(0, newline);
    return { id, message: newline < 0 ? "" : entry.slice(newline + 1) };
  });
}

/** The scan over every commit message. */
function historyFindings(commits, matcher) {
  return commits.flatMap(({ id, message }) =>
    scanText(`commit ${id.slice(0, 12)}`, message, matcher));
}

// --------------------------------------------------------------------------------- report

/** Prints a rule's result and its breaches; true when it holds. */
function report(title, breaches, note) {
  if (breaches.length === 0) {
    console.log(`ok    ${title}${note ? ` (${note})` : ""}`);
    return true;
  }
  console.log(`FAIL  ${title}: ${breaches.length} breach${breaches.length === 1 ? "" : "es"}`);
  for (const { where, line, message } of breaches) {
    console.log(`      ${where}${line > 0 ? `:${line}` : ""}: ${message}`);
  }
  return false;
}

/** The words scan over the tree and the history; true when nothing is found. */
function checkWords(root, files) {
  const wordsFile = join(root, WORDS_PATH);
  if (!existsSync(wordsFile)) return report("words", [breach(WORDS_PATH, 0, "missing")]);
  const matcher = wordMatcher(parseWords(readFileSync(wordsFile, "utf8")));
  const inTree = report("words in the tree", treeFindings(root, files, matcher),
    `${files.length} files`);
  const commits = commitMessages(root);
  if (commits === null) {
    console.log("skip  words in commit messages (no git history here)");
    return inTree;
  }
  const inHistory = report("words in commit messages", historyFindings(commits, matcher),
    `${commits.length} commits`);
  return inTree && inHistory;
}

/** The rules on the source files and the requirement trace; true when all hold. */
function checkCode(root, files) {
  const sources = files.filter(isSource)
    .map((file) => ({ file, text: readText(root, file) ?? "" }));
  const tests = sources.filter(({ file }) => /\.test\.[cm]?[jt]s$/.test(file));
  const listPath = join(root, REQUIREMENTS_PATH);
  const listText = existsSync(listPath) ? readFileSync(listPath, "utf8") : null;
  const results = [
    report(`file size: at most ${CODE_LINES_MAX} lines of code`, sizeBreaches(sources)),
    report(`line width: at most ${LINE_WIDTH_MAX} characters`, widthBreaches(sources)),
    report(`names: no module called ${BANNED_NAMES.join(", ")}`, nameBreaches(files)),
    report("requirements: each covered, tests cover only listed ones",
      traceBreaches(listText, tests)),
  ];
  return results.every(Boolean);
}

/** Runs the check over `root`; true when every rule holds. */
export function run(root, { wordsOnly = false } = {}) {
  const files = listFiles(root);
  const code = wordsOnly ? true : checkCode(root, files);
  const words = checkWords(root, files);
  return code && words;
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  const known = new Set(["--words-only"]);
  const unknown = process.argv.slice(2).filter((argument) => !known.has(argument));
  if (unknown.length > 0) {
    console.error(`unknown argument ${unknown[0]}; usage: node tools/check.js [--words-only]`);
    process.exit(2);
  }
  const root = fileURLToPath(new URL("..", import.meta.url));
  const passed = run(root, { wordsOnly: process.argv.includes("--words-only") });
  console.log(passed ? "check passed" : "check failed");
  process.exit(passed ? 0 : 1);
}
