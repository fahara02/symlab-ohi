# Contributing

Thanks for improving Ohi. Use Node.js 22 or newer and npm 10 or newer:

```sh
npm ci
npm run check
npm test
```

CI runs the same on Linux and Windows, and the end-to-end tests against the pinned
`shruti-server` on Linux (`.github/workflows/ci.yml`). A rule counts only when a check enforces it;
if you add a rule, add its check to `tools/check.js` and a test to `tools/test/`.

## The checks

`npm run check` runs `tools/check.js`, Ohi's counterpart of Shruti's `cargo xtask check`. It has no
dependencies and prints one line per rule, with every breach under it:

| Rule | Limit |
|---|---|
| File size | 450 lines of code per source file that is not a test; blank and comment-only lines not counted. One idea per file, named after it |
| Line width | 100 characters, in every JavaScript and TypeScript file |
| Names | full words; no module or folder called `utils`, `helpers`, `common` or `manager` |
| Requirements | every requirement in `docs/requirements.md` is covered by a test, and every covered one is listed |
| Words | nothing from `tools/forbidden.txt`, no IPv4 address and no Windows drive path, in any file or in any commit message |

**Requirements.** A requirement is an id such as `REQ-HOOK-001` at the start of a row of the table
in `docs/requirements.md`. A test names what it covers in a comment right above it:

```js
// covers: REQ-HOOK-001, REQ-SINK-002
test("a ticket works once", async () => { … });
```

**Words.** This repository is public and its examples are neutral. The scan reads every file but
`tools/forbidden.txt` and every commit message back to the root commit. That file keeps each
word only as its SHA-256 (lower case), so the list itself names none of them. Only `127.0.0.1` and
`0.0.0.0` may appear as addresses: write a host name such as `hub.internal` or `host.example`
instead, and relative paths instead of paths on one machine. Product and customer names do not
belong here either. `npm run check:words` runs this scan alone; run it before you push, because a
commit message cannot be changed once others have it.

## Tests

`npm test` runs `tools/test.js`. It runs each package's `test/*.test.js` files with `node --test`
from the package's folder, bounded:

- `--test-concurrency=1`: one file at a time;
- `--test-timeout=180000`: no test runs longer than three minutes;
- `--max-old-space-size=256`: a heap of 256 MB at most;
- and the whole process of a package is stopped after ten minutes
  (`OHI_TEST_PROCESS_TIMEOUT_MS`).

Keep to these limits on your own machine too. When you run a test file by hand, bound it the
same way:

```sh
timeout 600 node --max-old-space-size=256 --test --test-concurrency=1 --test-timeout=180000 test/x.test.js
```

**End-to-end tests** are files named `*.e2e.test.js`. `npm test` leaves them out;
`npm run test:e2e` runs only them. They talk to a real hub at the path in `SHRUTI_SERVER`, and must
skip cleanly when it is not set. CI sets it to the `shruti-server` of the version in
`config.shruti` of the root `package.json`.

Give every change in behaviour a test, and every fixed fault a test that fails without the fix.

## The site

`site/` is the site at https://fahara02.github.io/symlab-ohi/: the front page in `site/src` (plain
JavaScript modules, no bundler), and `site/build.js`, which writes `site/_site` with the front
page's code panel cut from `examples/binding.js` and `docs/host.md` and a page for each document.

```sh
npm run site                       # then serve site/_site with any static server
```

`tools/test/site.test.js` (part of `npm test`) checks that the code panel is exactly the
repository's code, that the lamps are the conformance kit's checks, and that the simulated hub
refuses, holds and catches up as the real one does. `site/test/smoke.test.mjs` drives the built
site in headless Chromium; `sh site/test/container.sh` runs it in a Debian container with the
repository at `/w`, installing Node, Playwright and Chromium under `/w/target/site-test`.

## Commits

- One author per commit. No co-author lines and no trailers.
- Small steps, each one checked: `npm run check` and `npm test` pass before every commit.
- The subject says what changed, in plain words, prefixed by the part it touches when that helps:
  `ohi-host: the committer retries a lost ack`, `tools: the words scan reads commit messages`.
- Add user-visible changes to `CHANGELOG.md` under `[Unreleased]`, and file known faults you do
  not fix now as GitHub issues.

## Releases

The three packages are released together, at one version.

1. Set the version of every package in `npm/*/package.json`, then run `npm install` so the
   lockfile follows.
2. Move the `[Unreleased]` notes of `CHANGELOG.md` under a heading `## [X.Y.Z]` or
   `## [X.Y.Z-rc.N]`.
3. Check that the release is in order: `node tools/release.js verify vX.Y.Z`.
4. Tag `vX.Y.Z` (or `vX.Y.Z-rc.N`) and push the tag.

`.github/workflows/release.yml` then runs the whole check again, publishes each package whose
version is not yet on npm (a test build to `next`, a final release to `latest`) and creates the
GitHub Release with the changelog's section as its notes.
