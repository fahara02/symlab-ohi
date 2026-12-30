# The demo

The whole Ohi stack on one machine, with no keys: the hub with scripted recognisers, a host
binding, and a page that dictates into it.

```sh
npm install                                   # at the root of this repository
export SHRUTI_SERVER=/path/to/shruti-server   # 1.1.0-rc.9; else `shruti-server` on the PATH
npm run demo
```

Then open `http://127.0.0.1:3000`, choose a preset, press **Open**, then **Speak**. Ctrl-C stops
it (the hub drains first). `node examples/demo/run.js --check` only checks the config.

To get `shruti-server`, build it from Shruti's tag:

```sh
git clone --depth 1 --branch v1.1.0-rc.9 https://github.com/fahara02/symlab-shruti.git
cd symlab-shruti && cargo build --release -p shruti-serve --bin shruti-server
```

## What runs

| Part | File | Where |
|---|---|---|
| The hub | `examples/demo/server.toml` | `127.0.0.1:7700` (sessions), `127.0.0.1:7710` (admin) |
| The binding | `examples/demo/binding.js` | `127.0.0.1:3000`: the hooks, the sound sink, the page |
| The page | `examples/demo/page/` | served by the binding |
| The runner | `examples/demo/run.js` | `npm run demo` |

- **The hub** is `presets/server.toml` cut down for one machine: the hooks and admin listener on
  loopback, a file journal and spool under `examples/demo/.data/`, and two scripted recognisers
  (`kind = "scripted"`: fixed lines, part after part, and one for live words) in place of the
  paid ones. The runner writes a copy with its ports and folders and random hook and admin
  tokens, then starts `shruti-server` on it.
- **The binding** is `examples/binding.js` made whole: single-use tickets for the page, an
  authorise hook that lets the one demo person open the three profiles, a vocabulary hook, the
  committer storing every committed event once in memory, and the sound sink writing each
  forwarded part as a WAV file under `.data/sound/<dictation>/`. It also gives the page a ticket
  (`POST /app/ticket`), a dictation for a target (`POST /app/dictation`, through the admin
  listener) and what it stored (`GET /app/commits`).
- **The page** uses `@fhr-den/ohi-browser` and Ison from this repository's `node_modules`, with no
  bundler: the binding rewrites each bare import of a Symlab package to its served address, so the
  page and the workers load the same files. Everything it shows comes from Ohi's statuses,
  notices and events.

## Where ohi-browser takes Shruti's bridge options

The page sets the hub's release in one place (`examples/demo/page/app.js`):

```js
ohi = await createOhi({
  hubUrl: HUB,
  ticket: () => post("/app/ticket"),
  dictationFor: async (target) => (await post("/app/dictation", { target })).dictationId,
  person: { id: "person-demo" },
  preset: $("preset").value,
  hub: "1.1",                    // "1.0": handOver, segmentMarks and journal.reportLost off
  nadi: { traceparent: true },   // Nadi's switches; refused with hub: "1.0"
});
```

`hub` sets shruti-browser's `handOver`, `segmentMarks` and `journal.reportLost` for that release,
and allows or refuses `nadi`. Each may also be given on its own (`handOver: false`,
`segmentMarks: false`, `journal: { reportLost: false }`, `nadi: { traceparent, stats }`), as long
as it agrees with `hub`; `ohi.bridge` tells what is in use. See [browser.md](browser.md) for the
limits of shruti-browser 1.1.0-rc.9 with older hubs.

## The same stack in the tests

`npm/ohi-browser/test/demo.e2e.test.js` starts this demo (`startDemo` in `run.js`) on free ports
and drives it from an emulated browser tab (Shruti's Maya: shruti-browser's own page and worker in
Node.js) with a fake capture of synthetic speech: a dictation with a lost microphone, every phrase
stored once by the committer, and a conversation whose heard parts are archived. CI's
end-to-end job runs it against the pinned `shruti-server` (`SHRUTI_SERVER`).
