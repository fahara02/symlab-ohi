# Requirements

Every requirement below is covered by at least one test that names it in a `// covers:` line;
`node tools/check.js` checks both ways.

## REQ-OHI-BROWSER: the browser entry (`@fhr-den/ohi-browser`)

| Id | Requirement |
|---|---|
| REQ-OHI-BROWSER-001 | `createOhi` opens shruti-browser with the preset's cut policy, the signed-in person's device journal (nothing unconfirmed dropped by default) and the host's ticket; `open(target)` attaches as the preset's role unless the host names one. |
| REQ-OHI-BROWSER-002 | The presets (dictation, conversation, hold-to-talk) are cut policies shruti-browser accepts. |
| REQ-OHI-BROWSER-003 | Every tab state has a plain message with a tone; a host replaces any text by its key; texts are filled from the state's values, with plurals. |
| REQ-OHI-BROWSER-004 | A lost microphone, forced voice processing, a handover, a drain, `replaced`, `speakerElsewhere`, `quotaFull` and each way of ending have their own words; listening says how long it has been quiet, by the page's clock. |
| REQ-OHI-BROWSER-005 | The device's notices come from the journal (quota low and full, lost keys, evicted rows, ephemeral storage), the storage status and dropped sound, clear when their cause ends, and are not raised for drops the host made itself. |
| REQ-OHI-BROWSER-006 | The hub's readiness is counted in parts (missing, not heard, being heard, awaited) and said in words, without working anything out but the counts. |
| REQ-OHI-BROWSER-007 | `hub: "1.1"` or `"1.0"` sets `handOver`, `segmentMarks`, `journal.reportLost` and Nadi for that hub release in one place; turning on what the hub refuses is refused before anything starts. |
| REQ-OHI-BROWSER-008 | Nadi's `traceparent` and `stats` are off unless asked, passed to shruti-browser when asked, and refused for a 1.0 hub. |
| REQ-OHI-BROWSER-009 | The hub's messages come as events: live words, phrases with their marks, discards, parts not heard, missing parts, and the segment mark of the first part after a device change, a lost microphone or a gap. |
| REQ-OHI-BROWSER-010 | Ison's hint marks come apart as capture hints; every mark still reaches `onCaptureMark`. |
| REQ-OHI-BROWSER-011 | With `terms`, Nighantu's proposals come for each phrase while someone listens; a lexicon that throws never breaks a phrase. |
| REQ-OHI-BROWSER-012 | Bad options are refused by name with a TypeError before anything starts, and an empty dictation id from the host is refused. |
| REQ-OHI-BROWSER-013 | A dictation that ended before the hub had all its sound is replaced through the host (`replacementFor`, else `dictationFor({ replaces, target })`) with the target it was opened for. |
| REQ-OHI-BROWSER-014 | A refused call has plain words by its code. |
| REQ-OHI-BROWSER-015 | Over the real hub with a fake capture of synthetic speech, a dictation's phrases reach the page, each is stored once by the binding's committer, and a conversation's heard parts are archived as WAV files by the sound sink. |
| REQ-OHI-BROWSER-016 | Over the real hub, a capture's lost-microphone mark shows as `micLost` in the status and as the segment mark of the next part, and no part is missing. |
| REQ-OHI-BROWSER-017 | `presets/server.toml` with each profile, and the demo's config, pass `shruti-server --check-config` of the pinned Shruti. |
| REQ-OHI-BROWSER-018 | The demo serves its page and the Symlab browser modules (bare imports rewritten to served addresses) and nothing outside them, and writes its config with its own ports and folders. |
| REQ-OHI-BROWSER-019 | `openCall(target, { participant, track })` asks the host for the participant's dictation of the call (`dictationFor({ call, participant })`), attaches as the speaker, speaks from the device's microphone source, labels every part with the participant, and starts Ison on the track with Ohi's sink. |
| REQ-OHI-BROWSER-020 | `source: "remote"` captures a remote party's track from shruti-browser's "remote" source, beside the device's microphone. |
| REQ-OHI-BROWSER-021 | A call tap ends once, with why: `stop()` (Ison stops and drains first, then the open part is cut and kept), the track ending (where Ison ended), Ison's own end or failure, or the worker taking the capture away (`replaced` …). |
| REQ-OHI-BROWSER-022 | A track the call client turns off (`enabled = false`) pauses the dictation and stops the capture, so the muted time is not captured; turned on again, a new capture starts, labelled again. |
| REQ-OHI-BROWSER-023 | Bad call options are refused by name with a TypeError before anything opens; a refused speak (`speakerElsewhere`, `micElsewhere` …) leaves the dictation and throws. |
| REQ-OHI-BROWSER-024 | Over the real hub, two participants' devices each tap their own track, and one also a third participant's remote track: each participant has a dictation, every phrase carries its participant's label and is stored once, a second tap of a voice already tapped is refused (`speakerElsewhere`), a mute pauses, and a track's end and `stop()` end their taps. |

## REQ-OHI-HOST: the host binding (`@fhr-den/ohi-host`) and its conformance kit (`@fhr-den/ohi-conformance`)

| Id | Requirement |
|---|---|
| REQ-OHI-HOST-001 | The hooks are one plain `(request, response)` handler, for `http.createServer` or a router (prefix taken off, body parsed or not); the hub's token is checked in constant time before any body is read, several tokens may be given while one is rotated, and leaving the token out is refused (null turns the check off on purpose). |
| REQ-OHI-HOST-002 | identify gets `{ token, peer, traceparent, signal }`, answers a known ticket with a principal (and person, tenant) the hub takes, 401 for an unknown or empty ticket, and never passes on a name that does not fit (500 `badAnswer`). |
| REQ-OHI-HOST-003 | authorise gets `{ principal, onBehalfOf, tenant, ask, target }`, `target` typed as open (profile, role) or dictation (id, role, message); an ask it does not know is refused unasked; it answers `allow` and only a reason that fits. |
| REQ-OHI-HOST-004 | vocabulary answers the host's terms ranked by the caller's priors (later layers winning), each word once, only words of 1 to 64 characters, cut to 200 or the limit given. |
| REQ-OHI-HOST-005 | A request that does not fit (not JSON, not an object, a field of the wrong type, too large, the wrong method or path) is refused by name with 400, 405, 404 or 413 before any callback runs. |
| REQ-OHI-HOST-006 | A callback that throws or runs past its deadline gets a safe no: identify and vocabulary 503 (`hostError`, `timeout`), authorise `allow: false` with `hostError` or `hostTimeout`; `onError` is told, and the callback's signal is aborted at the deadline. |
| REQ-OHI-HOST-007 | The hub's traceparent reaches every callback, parsed; one that does not fit the W3C form is dropped. |
| REQ-OHI-HOST-008 | The committer stores each event exactly once by dictation and seq: an ack is sent only after the dictation's `storeBatch` resolved, a failed transaction acks nothing of its dictation and holds no other up, and events given again after a lost ack are skipped. |
| REQ-OHI-HOST-009 | `storeBatch(events, marker)` is called once per dictation per round with its new events in seq order, each with the hub's raw event and its typed `view`, and the marker `{ dictationId, seq }` to write in the same transaction; `lastSeq` gives what is stored. |
| REQ-OHI-HOST-010 | After a crash between the transaction and the ack, a new committer on the same database stores the rest and nothing twice. |
| REQ-OHI-HOST-011 | `run` pauses after failed rounds with a growing, jittered, bounded pause, waits the hub's `retryAfterMs` while it drains, and `stop` lets a waiting pull go at once without reporting it as a failure. |
| REQ-OHI-HOST-012 | Reports (lost, soundNotForwarded, lostOnDevice, deviceStats, alert, kinds added later) are handed on once; one whose handler fails is kept and handed on again; items that do not fit and a seq past the host's last are reported, never thrown. |
| REQ-OHI-HOST-013 | Each event is read typed: phrase (with fromUnvoiced, segment, soundSha256, rehomedFrom, label, saidAtMs), notHeard (with its reason and `unvoiced`), discarded (with its range and why), missing (with its range, open while its end is not known); a kind not known is passed through as not known; a phrase's key is its origin when re-homed. |
| REQ-OHI-HOST-014 | A dictation's sample accounting finds parts ended twice, part numbers skipped, gaps and overlaps, and takes a discarded part inside a missing run as no overlap. |
| REQ-OHI-HOST-015 | Duplicates the committer refused, and those the host reports, go to the hub's duplicates endpoint after a round; a report that fails is kept for the next. |
| REQ-OHI-HOST-016 | The sound sink checks the token, the part's names, the body's SHA-256 and the samples' SHA-256 before the host's `keep(meta, wav)` is called with a stream of the checked bytes; it answers 204 only once `keep` resolved 204, 410 for a part not wanted, 503 for a failure or a deadline, and keeps a part posted twice at once only once. |
| REQ-OHI-HOST-017 | The file archive writes each part and its record synced and renamed into place before it says kept, once per part and digest, never outside its folder, and writes nothing for a part not wanted. |
| REQ-OHI-HOST-018 | The Smriti archive uploads each part to Smriti's intake with its labels, its SHA-256 for Smriti to check, an idempotency key made from the part and a child span of the hub's trace, and says kept only on a receipt for the part's own object; labels follow Smriti's rules; a unix socket is reached by its path. |
| REQ-OHI-HOST-019 | The admin client covers every endpoint of the admin listener (`open(dictation, target, profile)`, `dictations(target)`, `end`, `grant`, `revoke(…, reason)`, pull, ack, the live kill switch, drain, duplicates) and types each failure as `refused` (final) or `unavailable` (send again; with `retryAfterMs` while the hub drains). |
| REQ-OHI-HOST-020 | Health, readiness (false while the hub drains) and the metrics come from the health listener; the metrics are parsed and summed by name and labels, so spend and alerts are read from the series. |
| REQ-OHI-HOST-021 | Nadi's `deviceStats` and `alert` items become typed callbacks and every other report goes on; a child span keeps the hub's trace and flags, and a parent that does not fit gives none. |
| REQ-OHI-HOST-022 | Through Nighantu, an optional peer, committed phrases are matched against the caller's terms with the caller's priors (a lexicon kept per caller, bounded), numbers, units and patterns only ever exactly; the committer gives the proposals of each stored phrase to `onTerms`, and a matcher that fails never fails a round. |
| REQ-OHI-HOST-023 | Every export has its type in `index.d.ts`, and the package depends on nothing but Node.js built-ins. |
| REQ-OHI-HOST-030 | A binding built on ohi-host passes every check of the kit, from its URL with a probe. |
| REQ-OHI-HOST-031 | Each way of breaking the contract fails its own check: a ticket used twice, no token check, a dictation allowed to anyone, the trace dropped, a 2xx before the sound is kept, a committer that stores twice. |
| REQ-OHI-HOST-032 | The kit runs in process on a binding's handlers and functions, and skips, with the reason, what the binding does not offer. |
| REQ-OHI-HOST-033 | `npx ohi-conformance <url>` runs the kit from the command line: exit 0 when nothing fails, 1 when a check fails or the kit cannot run, 2 for a usage problem; `--json` prints the results. |
| REQ-OHI-HOST-034 | The kit's fake hub gives events after each acked seq, reports once, drops acks when told so that events come again, takes the duplicates report and checks its token. |
| REQ-OHI-HOST-040 | Over the real hub, a binding on ohi-host identifies and authorises a client, a committed phrase is stored once with the samples' digest and the trace, its discarded neighbour comes with its range, its sound is kept with the same digest and trace, the vocabulary hook gets the trace, and the admin calls (live, duplicates, metrics, revoke, end, a typed refusal, drain to exit 0) work. |
