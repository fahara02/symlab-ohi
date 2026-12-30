// What the release workflow asks of the repository. No dependencies.
//
//   node tools/release.js verify v1.0.0-rc.1   the tag's form, every package at its version,
//                                              and a CHANGELOG section for it; exits 1 if not
//   node tools/release.js order                the package folders, each after what it needs
//   node tools/release.js notes 1.0.0-rc.1     the CHANGELOG section of a version, for the notes
//
// Ohi's packages are released together: one tag, one version for all of them.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** A release tag: vX.Y.Z, or vX.Y.Z-rc.N for a test build. */
export const TAG_FORM = /^v(\d+\.\d+\.\d+(?:-rc\.\d+)?)$/;

const root = fileURLToPath(new URL("..", import.meta.url));
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

/** The workspace packages, as { folder, name, version, needs } with folder relative to root. */
export function workspacePackages(base = root) {
  const found = [];
  for (const pattern of readJson(join(base, "package.json")).workspaces ?? []) {
    const parents = pattern.endsWith("/*") ? [pattern.slice(0, -2)] : [];
    const folders = parents.length === 0 ? [pattern] : parents.flatMap((parent) =>
      existsSync(join(base, parent))
        ? readdirSync(join(base, parent)).map((name) => `${parent}/${name}`)
        : []);
    for (const folder of folders) {
      const manifestPath = join(base, folder, "package.json");
      if (!existsSync(manifestPath)) continue;
      const manifest = readJson(manifestPath);
      const needs = Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies });
      found.push({ folder, name: manifest.name, version: manifest.version, needs, manifest });
    }
  }
  return found.sort((a, b) => a.folder.localeCompare(b.folder));
}

/** The packages in publishing order: each after the workspace packages it needs. */
export function publishOrder(packages) {
  const ordered = [];
  const placed = new Set();
  const names = new Set(packages.map(({ name }) => name));
  for (let round = 0; round < packages.length && ordered.length < packages.length; round += 1) {
    for (const pack of packages) {
      if (placed.has(pack.name)) continue;
      const waiting = pack.needs.filter((need) => names.has(need) && !placed.has(need));
      if (waiting.length > 0) continue;
      ordered.push(pack);
      placed.add(pack.name);
    }
  }
  if (ordered.length < packages.length) throw new Error("the workspace packages need each other");
  return ordered;
}

/** The CHANGELOG section of `version`, without its heading; null when there is none. */
export function changelogSection(text, version) {
  const lines = text.split(/\r?\n/);
  const heading = new RegExp(`^## \\[${version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]`);
  const start = lines.findIndex((line) => heading.test(line));
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^## \[/.test(line) || /^\[[^\]]+\]:\s/.test(line));
  const body = (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
  return body === "" ? null : body;
}

/** Every reason the tag cannot be released as it stands; empty when it can. */
export function tagProblems(tag, packages, changelog) {
  const form = TAG_FORM.exec(tag);
  if (!form) return [`tag ${tag} is not vX.Y.Z or vX.Y.Z-rc.N`];
  const version = form[1];
  const problems = packages.filter((pack) => pack.version !== version)
    .map((pack) => `${pack.name} is at ${pack.version}, not ${version}`);
  for (const pack of packages.filter(({ manifest }) => manifest.private)) {
    problems.push(`${pack.name} is private and cannot be published`);
  }
  if (packages.length === 0) problems.push("no workspace packages found");
  if (changelog === null || changelogSection(changelog, version) === null) {
    problems.push(`CHANGELOG.md has no section "## [${version}]" with notes in it`);
  }
  return problems;
}

function main(command, argument) {
  const packages = workspacePackages();
  const changelogPath = join(root, "CHANGELOG.md");
  const changelog = existsSync(changelogPath) ? readFileSync(changelogPath, "utf8") : null;
  if (command === "verify") {
    const problems = tagProblems(argument ?? "", packages, changelog);
    for (const problem of problems) console.error(`release: ${problem}`);
    if (problems.length === 0) console.log(`release: ${argument} can be released`);
    return problems.length === 0 ? 0 : 1;
  }
  if (command === "order") {
    for (const pack of publishOrder(packages)) console.log(pack.folder);
    return 0;
  }
  if (command === "notes") {
    const notes = changelog === null ? null : changelogSection(changelog, argument ?? "");
    if (notes === null) {
      console.error(`release: CHANGELOG.md has no notes for ${argument}`);
      return 1;
    }
    console.log(notes);
    return 0;
  }
  console.error("usage: node tools/release.js verify <tag> | order | notes <version>");
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv[2], process.argv[3]));
}
