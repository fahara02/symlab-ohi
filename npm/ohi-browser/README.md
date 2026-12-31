# @fhr-den/ohi-browser

Ohi's browser entry. One call sets up Shruti's browser SDK in a tab, with a preset (dictation,
conversation, hold-to-talk), the bridge settings of the hub in use (`hub: "1.1" | "1.0"`), states
and notices in plain words, and the hub's messages as events (live words, phrases, discards,
segment marks, readiness counts, capture hints, term proposals). Headless.

```js
import { createOhi } from "@fhr-den/ohi-browser";

const ohi = await createOhi({ hubUrl, ticket, dictationFor, person: { id }, preset: "dictation" });
const note = await ohi.open({ note: "weekly-meeting" });
note.onStatus((status) => show(status.text, status.notices));
note.onPhrase((phrase) => add(phrase.text));
```

A video call's audio, one dictation per participant, each part labelled with who spoke: hand
`openCall` your call client's microphone track.

```js
const call = await ohi.openCall({ meeting: "weekly" }, { participant: me.id, track });
call.dictation.onPhrase((phrase) => add(phrase.label, phrase.text));
```

Peer dependencies: `@fhr-den/symlab-shruti-browser` ≥ 1.1.1 and `@fhr-den/symlab-ison`
≥ 1.3.0. Every option, status and event: `docs/browser.md` in the Ohi repository.

Not certified; no claim of compliance with any standard. Licence: MIT.
