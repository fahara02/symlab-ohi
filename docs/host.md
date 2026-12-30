# The host binding: `@fhr-den/ohi-host`

A project adds one thing to Ohi: its host binding. The hub (`shruti-server`) asks the binding who a caller is
and what they may do; the binding opens dictations, stores what was said and keeps each heard part's sound.
`@fhr-den/ohi-host` is that binding's toolkit, over the HTTP contract of Shruti's `docs/host-api.md` (Shruti
1.1.0-rc.9). ESM, Node.js 22 or later, no dependencies, no global state, types in `index.d.ts`.

Not certified; no claim of compliance with any standard.

| Part | What it does |
|---|---|
| [`hooksHandler`](#hooks) | identify, authorise and vocabulary as one plain `(req, res)` handler |
| [`Committer`](#committer) | pulls committed events, stores each exactly once with `storeBatch`, then acks |
| [`soundSink`](#sound-sink) | keeps each heard part's sound, checked, before it answers 204 |
| [`AdminClient`](#admin-client) | every admin endpoint, with typed refusals |
| [Nadi](#nadi) | the devices' stats and the budget alerts as callbacks; the trace carried on |
| [Terms](#terms-nighantu) | key terms ranked by priors for the vocabulary; Nighantu's proposals for stored phrases |

```sh
npm install @fhr-den/ohi-host
npm install @fhr-den/symlab-shruti-nighantu   # optional: only for term matching
```

## Hooks

```js
import express from "express";
import { hooksHandler } from "@fhr-den/ohi-host";

const hooks = hooksHandler({
  token: process.env.OHI_HOOK_TOKEN, // the hub's hook_token_env
  identify: async ({ token, peer, traceparent }) => {
    const who = await tickets.redeem(token); // single use, short lived
    return who ? { principal: who.account, onBehalfOf: who.person, tenant: who.office } : null;
  },
  authorise: async ({ principal, onBehalfOf, tenant, ask, target, traceparent }) => {
    return withTenant(tenant, async (db) => {
      if (target.kind === "open") return db.mayOpen(onBehalfOf, target.profile);
      const ok = await db.mayUse(onBehalfOf, target.dictationId, target.role);
      return ok ? true : { allow: false, reason: "consentWithdrawn" };
    });
  },
  vocabulary: async ({ dictationId, traceparent }) => db.termsFor(dictationId), // optional
});

const app = express();
app.use("/hooks", hooks);            // or http.createServer(hooks); express.json() before it is fine
```

Each callback is an async function of one object; the host runs its own tenant scope inside it.

| Callback | Gets | Answers |
|---|---|---|
| `identify` | `{ token, peer, traceparent, signal }` | `{ principal, onBehalfOf?, tenant? }`, or `null` for an unknown caller |
| `authorise` | `{ principal, onBehalfOf, tenant, ask, target, traceparent, signal }` | `true`, `false`, or `{ allow, reason? }` |
| `vocabulary` | `{ dictationId, traceparent, signal }` | strings, terms `{ text, id?, prior? }`, or `{ terms, priors }` |

- **`target`** is the ask typed: `{ kind: "open", profile, role }` or `{ kind: "dictation", dictationId, role,
  message }` (`message`: a message in a session rather than an attach). `ask` is what the hub sent. An ask of a
  kind the binding does not know is refused before `authorise` is called (`reason: "unknownAsk"`).
- **The token** is checked in constant time before the body is read. Give a list while rotating it. Leaving it
  out is an error; `token: null` turns the check off on purpose.
- **Validation.** A body that is not a JSON object, a field of the wrong type, more than 16 KiB, a wrong method
  or path is refused by name (`{ problem, path }`, 400, 413, 405, 404) and no callback runs. Names the binding
  answers must fit the hub (1 to 128 characters, no control character), or the answer is 500 `badAnswer`.
- **Deadlines and errors.** Each callback has `timeoutMs` (1500; keep it under the hub's `timeout_ms`, 2000) and
  a `signal` aborted at the deadline. Every failure is a "no" the hub understands:

  | Hook | Throws | Runs late |
  |---|---|---|
  | identify | 503 `hostError` | 503 `timeout` |
  | authorise | 200 `{ allow: false, reason: "hostError" }` | 200 `{ allow: false, reason: "hostTimeout" }` |
  | vocabulary | 503 `hostError` | 503 `timeout` |

  `onError(error, { hook })` hears of each one.
- **Traceparent.** The hub sends its span of the dictation's trace to the vocabulary hook (identify and
  authorise run before a hello is read, so they have none). It reaches the callback parsed (`traceparent`,
  `trace`); a value that does not fit the W3C form is dropped.

### Vocabulary ranking

The hub takes at most 200 words of 1 to 64 characters, and Setu cuts each recogniser's list from the end to its
own limit (`keyterms_max`), so the order is the ranking. The vocabulary answer is ranked by prior (highest
first, equal priors in the host's order), folded so each word comes once, and cut to `vocabularyLimit`:

```js
vocabulary: async ({ dictationId }) => {
  const { tenant, person } = await db.ownerOf(dictationId);
  return { terms: await db.terms(tenant), priors: mergePriors(await db.priors(tenant), await db.priors(person)) };
},
```

`rankTerms(terms, { limit, priors, aliases })` and `mergePriors(...layers)` (later layers win: tenant, then
person) are exported for the host's own use.

## Committer

```js
import { AdminClient, Committer, phraseKey } from "@fhr-den/ohi-host";

const admin = new AdminClient({ url: "http://127.0.0.1:7710", token: process.env.OHI_ADMIN_TOKEN });
const committer = new Committer({
  admin,
  lastSeq: (dictationId) => db.lastEventSeq(dictationId),           // 0 for none
  storeBatch: (events, marker) =>
    db.transaction(async (tx) => {
      for (const e of events) {
        if (e.view.ending === "phrase") await tx.upsertLine(phraseKey(e.view), e.view); // by (dictationId, part)
        else await tx.keepEvent(e.dictationId, e.seq, e.event);
      }
      await tx.setLastEventSeq(marker.dictationId, marker.seq);      // in the same transaction
    }),
  report: (item) => alerts.handle(item),                             // lost, soundNotForwarded, deviceStats, ...
});
committer.run({ onError: (error) => log.warn(error.message) });
// on shutdown: committer.stop()
```

- **One transaction per dictation.** Each round pulls, then calls `storeBatch(events, marker)` once per dictation
  with its new events in seq order; the host writes the lines and `marker.seq` (its last_event_seq) together. The
  ack is sent only after `storeBatch` resolves. A batch that throws acks nothing of its dictation and holds no
  other dictation up; the round rejects with a `StoreError` naming the failures, and the events come again.
- **At least once, stored once.** After a crash between the transaction and the ack the hub gives the same events
  again; `lastSeq` skips them. Store phrases idempotently by `(dictationId, part)` as well (`phraseKey(view)`, the
  origin when a part was re-homed), so a part heard again in a new dictation is kept once. `storeBatch` may resolve
  `{ duplicates }` for phrases it found already kept; the committer reports them to the hub (P7).
- **Every event typed.** Each event is the hub's commit (`dictationId`, `seq`, `tenant`, `onBehalfOf`,
  `traceparent`, `event`) plus `view`, its typed reading:

  | `view.ending` | From | Fields |
  |---|---|---|
  | `phrase` | `phrase` | `part`, `start`, `length`, `text`, `fromUnvoiced`, `segment`, `soundSha256`, `rehomedFrom`, `label`, `saidAtMs` |
  | `notHeard` | `notHeard` | `part`, `start`, `length`, `reason`, `unvoiced` (the reason `unvoiced`: silence), `segment` |
  | `discarded` | `discarded` | `part`, `start` (its `partStart`), `length`, `why` (`silent`, `short`), `segment` |
  | `missing` | `missing` | `part`, `last`, `from`, `to` (null while the end is not known) |

  Other kinds (`placed`, `undone`, `finished`, ...) have `ending: null`; a kind this version does not know has
  `known: false` and is stored all the same. `accountSamples(views)` checks a dictation's sample accounting
  (every part ends once; ranges follow one another with no gap and no overlap).
- **Reports.** Items with a `kind` at the top go to `report(item)`, each once: `lost`, `soundNotForwarded`,
  `lostOnDevice`, `deviceStats`, `alert`, and kinds added later as they came. The hub gives each only once, so a
  report whose handler throws is kept and handed on again next round. Two are the committer's own:
  `ohi.seqGap` (a seq past the host's last_event_seq) and `ohi.malformed` (an item it could not read).
- **Handover.** A speaker handed over to another device needs nothing of the host: parts come in seq order as
  always; held parts that never came are `missing` with their range when the hold ends.
- **Backoff and stop.** `run()` tries a failed round again after a growing, jittered pause (`firstPauseMs` 1 s
  to `maxPauseMs` 60 s), or after the hub's `retryAfterMs` while it drains. `stop()` lets a waiting pull go at once.
  `round()` runs one round by hand.

## Sound sink

```js
import { soundSink, fileArchive, smritiArchive } from "@fhr-den/ohi-host";

const sink = soundSink({
  token: process.env.OHI_HOOK_TOKEN,                      // the profile's forward_sound token_env
  keep: async (meta, wav) => {                             // or keep: fileArchive({...}) / smritiArchive({...})
    if (await consent.withdrawn(meta.onBehalfOf)) return 410;
    await archive.put(`${meta.dictationId}/${meta.part}`, wav, meta.sha256);
    return 204;
  },
});
app.post("/hooks/sound", sink);
```

`keep(meta, wav)` is called only after the token, the part's names, the body's SHA-256 (`Shruti-Sha256`) and
the samples' SHA-256 (`Shruti-Sound-Sha256`, the phrase's `soundSha256`) were checked; `wav` is a stream of the
checked bytes. `meta` is `{ dictationId, part, partStart, sha256, soundSha256, tenant, onBehalfOf, traceparent,
bytes, signal }`.

| `keep` | The sink answers | The hub |
|---|---|---|
| resolves 204 | 204 | lets the sound go |
| resolves 410 | 410 | lets it go: not wanted (consent withdrawn, say) |
| throws, or runs past `timeoutMs` (4500) | 503 | posts it again later, until its hold ends |

A body or samples whose digest differs is 400 and never reaches `keep`. A part posted again while its first post
is still being kept waits for that one. Keep each part idempotently by `(dictationId, part, sha256)`.

**`fileArchive({ folder, gone? })`** writes `<folder>/<dictation>/<part>-<sha256>.wav` and a `.json` record (names,
digests, traceparent), each synced and renamed into place, before it says 204.

**`smritiArchive({ url | socketPath, token | tokenFile, labels?, gone? })`** uploads to Smriti's intake
(`POST /v1/offer/upload`) with `Smriti-Sha256` (Smriti checks it too), an idempotency key made from the part, a
child span of the hub's trace, and labels `ohi.kind`, `ohi.dictation`, `ohi.part`, `ohi.part-start`,
`ohi.sound-sha256`, `ohi.tenant`, `ohi.person`, `ohi.trace`, plus the host's own `labels(meta)`. It says 204 only on
a receipt (`accepted` or `already_accepted`) for the part's own object; anything else is a `SmritiError` and the
hub sends the part again.

## Admin client

```js
const admin = new AdminClient({
  url: "http://127.0.0.1:7710", token: process.env.OHI_ADMIN_TOKEN,
  healthUrl: "http://127.0.0.1:9100",                      // metrics_address: /healthz, /readyz, /metrics
});
const dictationId = await admin.open("meeting-12", { onBehalfOf: "person-4711", tenant: "office-3" }, "notes");
```

| Call | Endpoint |
|---|---|
| `open(dictation, target, profile)` | `POST /v1/admin/dictations` (`dictation`: the host's label or null) |
| `dictations(target?)` | `GET /v1/admin/dictations` |
| `end(dictationId, reason?)` | `POST /v1/admin/dictations/{id}/end` |
| `grant({ dictationId, person, roles, untilMs? })` | `POST /v1/admin/grants` |
| `revoke({ dictationId, person }, reason)` | `DELETE /v1/admin/grants` |
| `pull(...)`, `ack(acks)` | `GET /v1/admin/commits`, `POST /v1/admin/commits/ack` (the committer's) |
| `live(on)`, `liveState()` | `POST` and `GET /v1/admin/live`: the live words' kill switch |
| `drain({ graceMs? })` | `POST /v1/admin/drain` |
| `duplicates({ refused, passed })` | `POST /v1/admin/duplicates` |
| `healthz()`, `readyz()`, `metrics()` | the health listener; `readyz()` is false while the hub drains |

Every failure is an `AdminError` of one of two kinds:

- `AdminRefused` (`kind: "refused"`): the hub said no (400, 401, 403, 404, 409); the same call is refused again.
- `AdminUnavailable` (`kind: "unavailable"`): not reached, a timeout, a 5xx or 429; send it again. While the hub
  drains, `draining` is true and `retryAfterMs` says when.

Spend and budgets are not an admin endpoint: they are series on `/metrics`. `metrics()` parses the exposition;
`metrics.get(name, labels?)` sums a series (`shruti_alerts_total`, `shruti_sound_sent_ms_total`, ...).

## Nadi

```js
import { nadiReports, childTraceparent } from "@fhr-den/ohi-host";

new Committer({
  ...,
  report: nadiReports({
    onDeviceStats: (stats) => gauges.record(stats.dictationId, stats.stats.keptBytes, stats.final),
    onAlert: (alert) => pager.send(`${alert.budget} ${alert.meaning}: ${alert.value} over ${alert.limit}`),
    onOther: (item) => log.info(item.kind),                // lost, soundNotForwarded, lostOnDevice, ...
  }),
});
```

`readDeviceStats` and `readAlert` read one item; `ALERT_BUDGETS` names P6 (samples lost), P7 (duplicates that got
through) and P13 (restart over 5 s). Each commit's `traceparent` is the hub's span; `childTraceparent(parent)` makes
the span of the host's own next call (its database write, its archive call) in the same trace.

## Terms (Nighantu)

Nighantu (`@fhr-den/symlab-shruti-nighantu`, an optional peer dependency) proposes the spans of a phrase that are
probably a misheard term of the host's list. It never rewrites the text, and numbers, units and patterns of counts
are only ever matched exactly (`turbine 8` never matches `Turbine-7`); they come with a proposal as `attached`.

```js
import { termMatcher, mergePriors } from "@fhr-den/ohi-host";

const terms = termMatcher({
  terms: ({ tenant }) => db.terms(tenant),                             // [{ id, text, aliases?, prior? }]
  priors: async ({ tenant, onBehalfOf }) => mergePriors(await db.priors(tenant), await db.priors(onBehalfOf)),
});
new Committer({ ..., terms, onTerms: ({ dictationId, part, proposals }) => review.ask(dictationId, part, proposals) });
```

A lexicon is kept per caller (`cacheKey`, `cacheSize` 64, `cacheMs` 60 s). A matcher that fails is told to
`onError` and never fails a round. Without Nighantu installed, everything else works; `termMatcher` says how to
install it when first used.

## Testing a binding

`@fhr-den/ohi-conformance` checks a binding the way the hub calls it: see [conformance.md](conformance.md).
`npm/ohi-host/test/hub.e2e.test.js` runs a binding on ohi-host against the real hub (`SHRUTI_SERVER`).
