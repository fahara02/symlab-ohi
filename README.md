# Ohi

[![Check](https://github.com/fahara02/symlab-ohi/actions/workflows/ci.yml/badge.svg)](https://github.com/fahara02/symlab-ohi/actions/workflows/ci.yml)
[![MIT licence](https://img.shields.io/badge/license-MIT-16100f)](LICENSE)

Ohi is a pre-wired speech stack built from the Symlab libraries. A project brings only its own
host binding, a handful of HTTP hooks, and gets live dictation and conversation capture in the
browser, with no lost sound and every word committed exactly once into its own database.

Ohi writes no speech engine of its own. It is the wiring: a configured Shruti hub, a browser entry
that sets up Shruti's browser SDK over Ison capture, a host SDK for the binding, an archive for the
sound, and a conformance suite that says whether a binding does what the hub expects.

Not certified; no claim of compliance with any standard.

**[Wire it yourself on the Night Exchange](https://fahara02.github.io/symlab-ohi/)**: plug the five
hooks into a switchboard and put a meeting through a simulated hub, with the real binding code
beside each cord, the demo's steps and every document.

[![The Night Exchange: Ohi's five hooks as cords plugged into a switchboard, the line through, the code of the sound sink beside it](assets/lab-preview.jpg)](https://fahara02.github.io/symlab-ohi/)

## The parts

| Part | What it is | Pinned |
|---|---|---|
| Ohi server | Shruti's hub, `shruti-server`, configured by `presets/server.toml` and the profiles in `presets/profiles/` | Shruti 1.1.0-rc.9 |
| Browser SDK | `@fhr-den/symlab-shruti-browser`: one dictation shared by every tab, sound kept sealed on the device until the hub has it | 1.1.0-rc.9 |
| Capture | `@fhr-den/symlab-ison`: microphone capture in a worklet; 1.4 adds capture marks (device change, lost microphone, gaps) | 1.3.0 or later |
| Archive | Symlab Smriti: keeps each sound part across places that fail, and gives a receipt only when it is safe | 1.0.1 |
| `@fhr-den/ohi-host` | The host SDK: hooks with a typed target, the admin client, the exactly-once committer, the sound sink | 1.0.0-rc.1 |
| `@fhr-den/ohi-browser` | The browser entry: one call sets up a shared, tab-aware dictation per target, with presets and plain state messages | 1.0.0-rc.1 |
| `@fhr-den/ohi-conformance` | The conformance suite: what every host binding must do, checked against the binding's own endpoints | 1.0.0-rc.1 |

The three `ohi-*` packages are released together, one version for all of them. Test builds such
as 1.0.0-rc.1 are on npm's `next` tag; final releases are on `latest`.

The first test build is not on npm yet. Until it is, install from a clone of this repository:

```sh
git clone https://github.com/fahara02/symlab-ohi.git
npm install ./symlab-ohi/npm/ohi-host               # on the host's server
npm install ./symlab-ohi/npm/ohi-browser            # in the page
npm install -D ./symlab-ohi/npm/ohi-conformance
```

Once published, the same packages come from npm: `npm install @fhr-den/ohi-host@next`, and so on.

## Quick start

[docs/demo.md](docs/demo.md) runs the whole stack on one machine: the hub with the presets, a
minimal binding (`examples/`) and a page that dictates into it. Start there, then replace the
in-memory parts of the binding with your own database and archive.

## The host binding

The hub calls the host and the host calls the hub; nothing else talks to the host's data. The
contract is Shruti's `docs/host-api.md`; [docs/host.md](docs/host.md) is Ohi's account of it, with
every option of `@fhr-den/ohi-host`.

1. **identify**(ticket) → principal, on whose behalf, tenant. A ticket works once.
2. **authorise**(caller, target) → allow, or no with a reason. The target is typed: `open` (a
   profile and a role) or `dictation` (an existing dictation and a role).
3. **vocabulary**(dictation) → key terms, for the recognisers.
4. **commit**: the committer pulls committed events from the hub's admin listener, stores each
   once (by dictation and sequence number, in the host's own transaction) and only then acks.
5. **archive**: the sound sink receives each heard part's sound, checks its hash, hands it to the
   archive, and answers 2xx only once it is kept.

`@fhr-den/ohi-conformance` runs these against a binding's endpoints exactly as the hub calls
them. A binding is ready when every check passes.

## Compatibility

- **Ship the hub first.** Update `shruti-server` before the browser packages. A browser package of
  Shruti 1.1 says things in its hello and its cuts that an older hub refuses as unknown keys; a
  newer hub keeps working with older browser packages.
- **The bridge options.** While older hubs are still in use, turn the new messages off in the
  browser SDK's options, and turn them back on once every hub is updated:

  | Option | Turns off | Needed while hubs are older than |
  |---|---|---|
  | `segmentMarks: false` | why a part was cut at a capture mark (Ison 1.4); the parts are still cut there | Shruti 1.1 |
  | `handOver: false` | a speaker handing its unfinished parts to the tab or device that replaces it | Shruti 1.1 |
  | `journal.reportLost: false` | reporting rows lost on the device | Shruti 1.1 |

  [docs/demo.md](docs/demo.md) shows where `@fhr-den/ohi-browser` takes them.
- **Ohi's versions follow the hub's.** Ohi 1.0 is built and tested against the pinned Shruti
  above (`config.shruti` in `package.json`); the end-to-end tests run against that exact server.
  A new Shruti minor version comes with a new Ohi minor version.
- **Node.js 22 or newer** for `@fhr-den/ohi-host` and `@fhr-den/ohi-conformance`; the browser
  entry needs a browser with SharedWorker, Web Locks and IndexedDB, as Shruti's browser SDK does.

## Repository

| Path | What is there |
|---|---|
| `npm/ohi-host`, `npm/ohi-browser`, `npm/ohi-conformance` | The three packages, an npm workspace |
| `presets/` | The server configuration and the cut profiles |
| `examples/` | A complete minimal binding |
| `docs/` | The demo, the host binding, the requirements |
| `site/` | The site: the Night Exchange and the documents as pages (`npm run site`) |
| `assets/` | The site's preview image |
| `tools/` | The source checks, the bounded test runner, the release helper |

`npm run check` and `npm test` are what CI runs; see [CONTRIBUTING.md](CONTRIBUTING.md). The
layers and the reasons for them are in [DESIGN.md](DESIGN.md); security reports go as
[SECURITY.md](SECURITY.md) says.

## Licence

MIT. See [LICENSE](LICENSE).
