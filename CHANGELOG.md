# Changelog

All notable changes to Ohi are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/). The three packages, `@fhr-den/ohi-host`,
`@fhr-den/ohi-browser` and `@fhr-den/ohi-conformance`, are released together at one version; the
section of a version becomes its GitHub Release's notes.

## [Unreleased]

### Added

- The site, at https://fahara02.github.io/symlab-ohi/: the Night Exchange, a switchboard on
  which the five hooks are cords to plug in, over a simulated hub, with the real binding code
  beside it; the demo's steps; and the documents as pages. `npm run site` builds it into
  `site/_site`; `.github/workflows/pages.yml` publishes it from `main`.

## [1.0.0-rc.1]

The first test build of Ohi 1.0, on npm's `next` tag. It pins Shruti 1.1.0-rc.9.

### Upgrading

- Ohi 0.1 was work in progress and was never published; there is nothing to migrate from.
- Ship the hub (`shruti-server` 1.1.0-rc.9) before the browser packages. While older hubs are in
  use, set the browser SDK's bridge options (`segmentMarks: false`, `handOver: false`,
  `journal.reportLost: false`); the README lists what each turns off.

### Added

- `@fhr-den/ohi-host`: the host binding's SDK, with no dependencies.
  - Hooks over HTTP: `identify` a single-use ticket, `authorise` a typed target (`open` a profile
    with a role, or reach a `dictation` with a role; anything else is no target and is refused),
    and `vocabulary`. A call without the hub's token, or a binding that throws, is answered no.
  - The admin client: open, list and end dictations; grant and revoke roles; pull committed events.
  - The exactly-once committer: stores each committed event once, in order, by dictation and
    sequence number, and acks only after the store; survives a store that fails halfway and a lost
    ack. `storeBatch` gives each dictation's new events in one call, for one transaction.
  - The sound sink: checks each part's hash, hands it to the archive, and answers 2xx only once it
    is kept.
- `@fhr-den/ohi-browser`: `createOhi` sets up Shruti's browser SDK for the page, and `open(target)`
  asks the host's own server for the target's dictation and attaches to it. Cut presets
  (`dictation`, `conversation`, `holdToTalk`) and a plain message for every state, which a host may
  replace. Headless.
- `@fhr-den/ohi-conformance`: the checks every host binding must pass, run against the binding's
  own endpoints as the hub calls them: unknown tickets refused, a ticket that works once, the hub's
  token required, unknown asks refused, answers in the contract's shape, and a sound sink that
  keeps a part, is idempotent and refuses a body whose hash does not match.
- Presets: the server configuration (`presets/server.toml`: hooks, admin listener, sound spool,
  journal) and the profiles `dictation`, `conversation` and `hold-to-talk`. The accurate recogniser
  is a router over several members with daily budgets per member and per tenant; silent parts cost
  no paid call (`skip_silent`).
- A complete minimal binding in `examples/`.
- The repository's tooling: an npm workspace with a lockfile; `tools/check.js` (file size, line
  width, module names, the requirement trace, and a scan of the tree and of every commit message
  for forbidden words, IPv4 addresses and drive paths); `tools/test.js`, which runs every package's
  tests bounded in time and memory; CI on Linux and Windows with an end-to-end job against the
  pinned `shruti-server`; and a release workflow that publishes each package not yet on npm and
  creates the GitHub Release from this file.
- `README.md`, `DESIGN.md`, `CONTRIBUTING.md` and `SECURITY.md` for 1.0.
- Also in this build:
  - ohi-host: `AdminClient` failures are typed `refused` (final) or `unavailable` (retry, with
    `retryAfterMs` while the hub drains); drain, readyz, live switch, duplicates and metrics.
  - ohi-host: the committer reads every event kind typed (discard ranges, notHeard `unvoiced`,
    `segment`, `missing` with its range) and hands on reports (lostOnDevice, deviceStats, alert)
    once; unknown kinds pass through.
  - ohi-host: `fileArchive` and `smritiArchive` sound archives; Nadi helpers; optional Nighantu
    vocabulary ranking and term proposals (`onTerms`), numbers and units matched only exactly.
  - ohi-browser: `hub: "1.1" | "1.0"` sets every bridge option for the hub in use at once.
  - ohi-conformance: `npx ohi-conformance <url>`, 29 checks with ids.
  - A demo with no provider keys: `npm run demo` starts a scripted hub, a binding and a page.

### Changed

- The pinned Shruti moved from 1.1.0-rc.5 to 1.1.0-rc.9: the server, the browser SDK and the
  presets.
- The dictation preset cuts at the first natural pause after 1.5 s (`minPartMs: 1500`) and moves a
  hard cut to the quietest moment of its last 300 ms (`lookBackMs: 300`).
