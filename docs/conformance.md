# The conformance kit: `@fhr-den/ohi-conformance`

Every Ohi host binding, whatever it is written in, must do what the hub expects of it. The kit checks that,
calling the binding exactly as `shruti-server` does: the hooks, the sound sink and the committer. A binding
passes when no check fails.

```sh
npx ohi-conformance http://127.0.0.1:3000 --probe http://127.0.0.1:3000/conformance --open notes
```

```
ok   H01-identify   the identify hook refuses a call without the hub's token (401)
ok   H02            identify refuses an unknown ticket (401 or 403)
...
ok   C03            a crash before the ack resumes with every event stored once, none lost
29 passed, 0 failed, 0 skipped
```

Exit 0 when nothing fails, 1 when a check fails or the kit cannot run, 2 for a usage problem. `--json` prints
the results as JSON.

| Option | Meaning |
|---|---|
| `--token <t>` | the hub's hook token (default `$OHI_HOOK_TOKEN`) |
| `--sound-token <t>` | the sink's token (default: the hook token) |
| `--hooks-path <p>`, `--sound-path <p>` | where the hooks and the sink are (`/hooks`, `/hooks/sound`; `none`: no sink) |
| `--probe <url>` | the binding's conformance probe (below) |
| `--tickets <a,b,c>` | three or more fresh tickets, when there is no probe |
| `--open <profile>` | a profile the binding lets the ticket's caller open |
| `--hub-timeout-ms <ms>` | the hub's hook timeout (2000) |

## The checks

| Id | Check |
|---|---|
| H01-identify, -authorise, -vocabulary | each hook refuses a call without the hub's token, or with a wrong one (401) |
| H02 | identify refuses an unknown ticket (401 or 403) |
| H03 | identify names a known ticket: a principal (and person, tenant) of 1 to 128 characters |
| H04 | a ticket works once |
| H05 | identify refuses a body that does not fit, never naming a caller |
| H06 | authorise says no to an ask it does not know |
| H07 | authorise answers 200 with `allow` a boolean and a reason of up to 64 letters, digits, `-`, `_` |
| H08 | authorise refuses a dictation the caller has no right to |
| H09 | authorise never allows a body without a principal |
| H10 | authorise allows the open the binding says it allows (`--open`) |
| H11 | vocabulary answers 200 with at most 200 words of 1 to 64 characters |
| H12 | the hub's traceparent reaches the vocabulary callback |
| H13 | every hook answered within the hub's timeout |
| S01 | the sound sink refuses a part without the hub's token |
| S02, S03 | a body whose `Shruti-Sha256`, or samples whose `Shruti-Sound-Sha256`, do not match are refused |
| S04 | nothing was kept from the refused posts |
| S05 | the sink keeps a part and answers 2xx (or 410) |
| S06 | the part was kept before the 2xx |
| S07 | the hub's traceparent reached the archive |
| S08 | the same part posted again is answered the same |
| S09 | a part without a part number is refused |
| C01 | every event is stored once, in seq order, and acked up to the last seq |
| C02 | events given again after lost acks are stored once |
| C03 | a crash before the ack resumes with every event stored once, none lost |
| C04 | kinds and reports it does not know are passed by; the events after them are stored |
| C05 | the commits' traceparent is kept with the stored events |

The committer checks run the binding's committer against the kit's fake hub (`FakeHub`, an admin listener
that redelivers what is not acked and can drop acks), so they need the binding to start and stop its
committer on an address the kit gives, and to say what it stored. A check the binding offers no way to make is
skipped, with the reason; a skip is not a failure, but a 1.0 binding should skip nothing.

## The probe

A binding shows the kit what cannot be seen from outside through one endpoint, served only while it is tested
(never in production), with the hub's hook token. Each op is a JSON post; any answer but 200 means "not
offered".

| Op | Body | Answer |
|---|---|---|
| `ticket` | `{ op }` | `{ ticket }`: a fresh single-use ticket identify knows |
| `kept` | `{ op, dictationId, part, sha256 }` | `{ kept, traceparent }`: whether that part is kept, and the trace it came with |
| `traces` | `{ op }` | `{ traceparents }`: those the hooks were given |
| `stored` | `{ op, dictationId }` | `{ events: [{ seq, traceparent }] }`: what the committer stored, in order |
| `committer` | `{ op, action: "start", adminUrl, adminToken }` or `{ op, action: "stop" }` | `{}`: start the committer on that hub, or stop it (a crash, as far as acks go) |

`npm/ohi-conformance/test/reference-binding.js` is a complete binding with its probe, built on ohi-host.

## In process

```js
import { runConformance, formatResults } from "@fhr-den/ohi-conformance";

const outcome = await runConformance({
  hooks,                                   // request handlers, served on a loopback port by the kit
  sound: sink,
  token: process.env.OHI_HOOK_TOKEN,
  ticket: () => tickets.issue(),
  open: { principal: "desk-1", onBehalfOf: "person-1", profile: "notes" },
  kept: ({ dictationId, part, sha256 }) => archive.lookup(dictationId, part, sha256),
  traces: () => seenTraces,
  stored: (dictationId) => db.events(dictationId),
  committer: { start: ({ adminUrl, adminToken }) => startCommitter(adminUrl, adminToken), stop },
});
console.log(formatResults(outcome));
```

Or `url` (with `hooksPath`, `soundPath`), or `hooksUrl` and `soundUrl`, or a `probe` URL in place of the
functions. Options: `hubTimeoutMs` (2000), `committerWaitMs` (15000). The result is `{ pass, results: [{ id,
name, pass, found, skipped }], counts }`.
