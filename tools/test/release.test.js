// Tests of tools/release.js: tag form, lockstep versions, publishing order, release notes.

import { test } from "node:test";
import assert from "node:assert/strict";
import { changelogSection, publishOrder, tagProblems } from "../release.js";

const pack = (name, version, needs = []) =>
  ({ folder: `npm/${name}`, name, version, needs, manifest: {} });

const changelog = [
  "# Changelog", "", "## [Unreleased]", "", "## [1.0.0-rc.1] - 2026-12-31", "", "### Added", "",
  "- The first test build.", "", "## [0.1.0] - 2026-12-01", "", "- Earlier.", "",
  "[1.0.0-rc.1]: https://example.org/compare",
].join("\n");

test("the notes are the version's section, up to the next one", () => {
  assert.equal(changelogSection(changelog, "1.0.0-rc.1"), "### Added\n\n- The first test build.");
  assert.equal(changelogSection(changelog, "0.1.0"), "- Earlier.");
  assert.equal(changelogSection(changelog, "9.9.9"), null);
  assert.equal(changelogSection(changelog, "Unreleased"), null);
});

test("a tag is released only in form, in lockstep, and with notes", () => {
  const packages = [pack("a", "1.0.0-rc.1"), pack("b", "1.0.0-rc.1")];
  assert.deepEqual(tagProblems("v1.0.0-rc.1", packages, changelog), []);
  assert.equal(tagProblems("1.0.0-rc.1", packages, changelog).length, 1);
  assert.equal(tagProblems("v1.0.0-beta.1", packages, changelog).length, 1);
  assert.equal(tagProblems("v0.1.0", packages, changelog).length, 2);
  assert.equal(tagProblems("v1.0.0-rc.1", [pack("a", "1.0.0-rc.1")], null).length, 1);
});

test("a package is published after the workspace packages it needs", () => {
  const ordered = publishOrder([pack("c", "1", ["a", "outside"]), pack("b", "1", ["c"]),
    pack("a", "1")]);
  assert.deepEqual(ordered.map(({ name }) => name), ["a", "c", "b"]);
  assert.throws(() => publishOrder([pack("a", "1", ["b"]), pack("b", "1", ["a"])]));
});
