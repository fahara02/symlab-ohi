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
