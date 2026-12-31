# The browser entry: `@fhr-den/ohi-browser`

One call sets up Shruti's browser SDK (`@fhr-den/symlab-shruti-browser`) in a tab: one dictation
per target shared by every tab of the browser, one microphone per device, sound kept sealed on
the device until the hub has it. Ohi adds the presets, the bridge settings of the hub in use, the
states and notices in plain words, and the hub's messages sorted into events. It is headless:
nothing is styled, every text can be replaced.

```sh
npm install @fhr-den/ohi-browser@next @fhr-den/symlab-shruti-browser@next @fhr-den/symlab-ison
```

Peer dependencies: `@fhr-den/symlab-shruti-browser` 1.1.1 or later, `@fhr-den/symlab-ison`
1.3.0 or later (1.4 adds the capture marks: a lost microphone, a device change, a gap, hints).

## Setting up

```js
import { createOhi, describeError } from "@fhr-den/ohi-browser";
import { startCapture } from "@fhr-den/symlab-ison";

const ohi = await createOhi({
  hubUrl: "https://speech.example.test",                    // the Ohi server, behind your gateway
  ticket: (dictationId) => api.post("/speech/ticket", { dictationId }), // { token, expiresInMs }
  dictationFor: (target) => api.post("/speech/dictation", target).then((r) => r.dictationId),
  person: { id: signedIn.id },                               // owns the sound kept on this device
  preset: "dictation",                                       // or "conversation", "hold-to-talk"
  hub: "1.1",                                                // the hub release in use
});

const note = await ohi.open({ note: "weekly-meeting" });     // your server opens or finds it
note.onStatus((status) => render(status.text, status.tone, status.notices));
note.onLiveWords((live) => showLive(live.text));
note.onPhrase((phrase) => addPhrase(phrase.part, phrase.text));
```

To speak, hand Ison's sink to the dictation, then start the capture on it. The page never touches
the sound; the shared worker cuts, keeps and sends it:

```js
const [track] = (await navigator.mediaDevices.getUserMedia({ audio: true })).getAudioTracks();
const { port1, port2 } = new MessageChannel();
let capture;
try {
  await note.speak(port2, { stop: () => capture?.stop() });  // takeOver(...) for "Use it here"
  capture = await startCapture(track, { sink: port1 });
} catch (error) {
  track.stop();
  render(describeError(error).text);                         // speakerElsewhere, quotaFull …
}
```

## Options

| Option | Default | What it does |
|---|---|---|
| `hubUrl` | required | The Ohi server's address |
| `ticket(dictationId?)` | required | A fresh single-use ticket from your server, `{ token, expiresInMs }`; asked at attach and at half each ticket's life |
| `dictationFor(target)` | required | Your server opens or finds the target's dictation; resolves with its id |
| `replacementFor(old, target)` | `dictationFor({ replaces, target })` | A dictation in place of one that ended (`gone`) before the hub had all its sound; its kept parts are sent there |
| `person` | none | `{ id, key? }`: the signed-in person, owner of the sound kept on the device. `key` only opens rows an older shruti-browser sealed. Without a person nothing is kept |
| `preset` | `"dictation"` | A preset name ([presets.md](presets.md)) or your own `{ profile, role, cutting }` |
| `hub` | `"1.1"` | The hub release: the bridge settings below, in one place |
| `handOver`, `segmentMarks`, `reportLost` | from `hub` | Explicit bridge settings; each must agree with `hub` |
| `nadi` | both off | `{ traceparent, stats }`: a W3C trace per dictation, the device's stats every 30 s (Shruti's docs/nadi.md); needs `hub: "1.1"` |
| `journal` | nothing unconfirmed dropped | `{ bytesMax, ageMaxMs, reportLost, name }`, or `false` to keep nothing on the device |
| `quota` | the browser's | `{ softRatio, softBytes, hardBytes, everyMs }`: the room for kept sound |
| `messages` | English | Texts to replace, by key (see below) |
| `terms` | none | `{ lexicon, settings? }`: Nighantu's term proposals for each phrase |
| `transport`, `workerUrl`, `speakerSilentMs`, `shedPreviewsAtBuffers` | shruti-browser's | Passed through |
| `startCapture` | Ison's | The capture `openCall` starts (see [Calls](#calls)) |
| `onJournal`, `onStorage`, `onDropped` | none | shruti-browser's reports, after Ohi has taken them into its notices |

Every bad option is refused with a `TypeError` naming it, before anything starts.

## The hub's release: `hub`

Shruti's browser SDK of 1.1 says things an older hub refuses as unknown keys, and that hub ends
the session. Ship the hub first. While older hubs are still in use, `hub: "1.0"` sets every
bridge setting for them in one place:

| shruti-browser option | `hub: "1.1"` | `hub: "1.0"` | What it turns off |
|---|---|---|---|
| `handOver` | on | off | a replaced speaker sending the rest of its sound before the next one starts |
| `segmentMarks` | on | off | why a part was cut at a capture mark (the parts are still cut there) |
| `discardRanges` | on | off | a discard's range and why (the part is still discarded) |
| `journal.reportLost` | on | off | telling the hub of parts lost on the device |
| `nadi` | allowed | refused | trace context in the hello, the device's stats |

"1.1" means `shruti-server` 1.1.0-rc.9 or later (1.1.1 is the release); "1.0" means anything
older, the 1.1 release candidates before rc.9 included. With "1.0" every discard is sent bare
(its part only), since hubs older than 1.1.0-rc.8 refuse a discard's range and why.

`ohi.hub` and `ohi.bridge` tell which settings are in use.

## Statuses and notices

`dictation.describe()` (and each `onStatus`) gives `{ key, text, tone, state, quietMs?, notices }`.
`tone` is `ok`, `info`, `warn` or `error`; `quietMs`, while listening, is how long since a voice
was heard. `notices` are what the person should also see.

| Key | When | Default text |
|---|---|---|
| `connecting` | joining the hub | Connecting… |
| `speaking` | listening here | Listening |
| `micLost` | the microphone went away (Ison 1.4: muted, unplugged, the system took it) | The microphone went away (muted). Listening goes on when it is back |
| `paused`, `editing`, `viewing` | | Paused, Ready, Viewing |
| `speakerElsewhere` | another tab or window speaks | Listening in another tab |
| `micElsewhere` | the device's microphone is with another dictation | The microphone is in use in another dictation |
| `micFailed` | the page could not get the microphone | The microphone can't be used here |
| `speakerGone` | the speaking tab closed or crashed | The tab that was listening closed. Use it here to go on |
| `replaced` | another tab or device took over | Listening moved to another tab or device |
| `handingOver` | the hub asked this speaker to hand over | Sending the rest of the sound before listening moves to the other device |
| `quotaFull` | no room left for sound: paused, nothing lost | This device is out of room for sound: paused, nothing is lost |
| `offline` | the hub cannot be reached | Offline: what you say is kept on this device … |
| `draining` | the server is restarting (`goAway`, `draining`) | The server is restarting: back in a moment, nothing is lost |
| `ended`, `endedRevoked`, `endedGone`, `endedRefused`, `endedJournalFailed`, `endedSoundStopped` | the session ended, by reason | Ended … |

Notices, beside the status:

| Key | From | Clears |
|---|---|---|
| `processingForced` | the browser turned on voice processing the recording keeps off | when the state changes |
| `missing`, `notHeard`, `beingHeard`, `awaited`, `ready` | the hub's readiness, counted in parts | with the next readiness |
| `quotaLow`, `quotaFull` | the room for kept sound | `quotaOk` |
| `keyLost` | kept sound no key opens any more (site data cleared) | `ohi.dismiss(id)` |
| `evicted`, `ephemeralStorage` | the browser cleared kept sound; a private window | `ohi.dismiss(id)` |
| `notPersisted`, `storageLow`, `writeFailed` | the storage status | when the storage is fine again |
| `dropped` | kept sound dropped (age, room, gone …; never for your own purge or sign-out) | `ohi.dismiss(id)` |

The device's notices are also `ohi.notices()` and `ohi.onNotices(listener)`. Replace any text with
`messages: { key: "…" }`; `{name}` is filled from the state, `{s}` is a plural "s".
`describeError(error)` gives words for a refused call (`speakerElsewhere`, `quotaFull`,
`unsentKept`, `NO_LOCKS` …).

## Events

| Listener | Gets |
|---|---|
| `onLiveWords` | `{ part, settled, moving, text }` while a part is open (profiles with live words) |
| `onPhrase` | the phrase: `seq`, `part`, `text`, `language`, `confidence`, and its marks `label`, `saidAtMs`, `soundSha256`, `fromUnvoiced`, `segment` |
| `onDiscard` | `{ seq, part, partStart, length, why, segment }`: a part dropped on the device (`silent`, `short`) |
| `onNotHeard` | `{ seq, part, start, length, reason, segment }` (`unvoiced` is silence) |
| `onMissing` | `{ seq, part, last, from, to }`: parts that never arrived |
| `onSegment` | `{ part, on, after, why, samples, sampleRate }`: the first part after a device change, a lost microphone or a gap |
| `onReadiness` | the readiness counted: `{ ready, broken, missing, notHeard, beingHeard, awaited, notices }` |
| `onCaptureHint` | Ison's hints for the person recording: `clipping`, `tooQuiet`, `noWakeLock` |
| `onTermProposals` | `{ part, seq, text, proposals }`, with `terms` set |

shruti-browser's own listeners and calls pass through: `onState`, `onMessage`, `onCaptureMark`,
`onCaptureStopped`, `onResumeWanted`, `onLevel`, `speak`, `takeOver`, `label`, `stopSpeaking`,
`pause`, `unpause`, `micFailed`, `feed`, `send`, `synced`, `leave`; `dictation.handle` is the
handle itself.

## Calls

Ohi does not make calls. Your call client does, and it gives each participant's own microphone
as a `MediaStreamTrack`; hand that track to `openCall` and the participant's voice becomes a
dictation, every part labelled with who spoke:

```js
const call = await ohi.openCall({ meeting: "weekly" }, {
  participant: me.id,                 // 1 to 32 letters, digits, - or _: the label of every part
  track: callClient.microphoneTrack,  // your call client's microphone track
});
call.dictation.onPhrase((phrase) => addLine(phrase.label, phrase.text));
call.ended.then(({ why }) => showEnded(why));   // stopped, trackEnded, ended, failed, replaced …
// later
await call.stop();                    // or call.leave(): stop, then leave the dictation
```

`openCall` asks your server for the participant's dictation of the call:
`dictationFor({ call, participant })`, here `{ call: { meeting: "weekly" }, participant: me.id }`.
A dictation has one speaker, so each participant has a dictation of their own; your server keeps
them together as one call, and each phrase's `label` (and its `saidAtMs`) puts the lines in order
when you show the call as one transcript. Your authorise sees the speaker role, as for `open`.

### Which track to tap

| Mode | Use it when | How |
|---|---|---|
| Each device its own microphone (the default, recommended) | every participant runs your app | Each participant's browser calls `openCall` with its own microphone track. Every voice is captured once, by the device that has it: no duplicates, no echo of the other side, the best sound |
| `source: "remote"` | only one side records (the other has no app, or does not record) | The recording browser also calls `openCall` with a remote participant's track and `source: "remote"`, beside its own microphone. One remote track per device at a time; the sound is what the call delivered, after its network and codec |

Tap each voice once. If both sides tap the same voice (a participant's own device, and the other
side's `remote` tap of them), the second tap is refused with `speakerElsewhere`, since that
participant's dictation already has its speaker; nothing of the first is disturbed. Your call
client's own echo cancellation is what keeps the other side's voice out of a microphone track.

### What happens to the tap

| When | What Ohi does |
|---|---|
| `call.stop()` | Ison stops and drains its last frame, then the open part is cut and kept; `ended` gives `stopped`. The dictation stays attached |
| The track ends (the participant left) | Ison ends at the track's last sample (its `micLost` "ended" mark, then its end); the tap ends with `trackEnded` |
| Your call client mutes (`track.enabled = false`) | The dictation pauses: the capture stops at once and the hub is told, so the muted time is not captured, and nothing stands in for it. `track.enabled` is read every `muteCheckMs` (200 ms); a disabled track gives silence until the next read. Turned on again, a new capture starts, labelled again. `call.state()` is `muted` meanwhile |
| The browser mutes the track, or the device goes (Ison's `micLost`) | Ison marks where the sound went and pads nothing; the status says `micLost` and the next part says why. The tap goes on when sound comes back |
| The hub cannot be reached | shruti-browser keeps the sound on the device and sends it once it can, as for any dictation |
| Another tab or device takes the dictation over | The tap ends with the worker's reason (`replaced`) |

`openCall(target, options)`:

| Option | Default | What it does |
|---|---|---|
| `participant` | required | Whose voice: the label of every part |
| `track` | required | The participant's audio track; refused when it has ended |
| `source` | `"mic"` | `"mic"`: this device's own microphone. `"remote"`: a remote party's track, beside it |
| `role` | `"speaker"` | Asked of your authorise; a tap captures, so only `"speaker"` |
| `capture` | Ison's | Ison's settings (`workletUrl`, `workerUrl`, `frameMs` …); Ohi gives the sink, and a track's end always ends the capture |
| `muteCheckMs` | `200` | How often `track.enabled` is read |

A bad option is refused with a `TypeError` naming it, before anything opens. A refused speak
(`speakerElsewhere`, `micElsewhere`, `quotaFull` …) leaves the dictation and throws; give it to
`describeError` for words. Ohi imports `startCapture` from `@fhr-den/symlab-ison` when the first
call needs it; `createOhi({ startCapture })` gives your own (a prepared capture, say).

## Term proposals (Nighantu)

```js
import { Lexicon } from "@fhr-den/symlab-shruti-nighantu";

const lexicon = new Lexicon([{ id: "room-north", text: "North Room" }, { id: "plan-b", text: "Plan B" }]);
const ohi = await createOhi({ ...options, terms: { lexicon, settings: { minScorePermille: 700 } } });
note.onTermProposals(({ part, proposals }) => offer(part, proposals));
```

`lexicon` may also be `(target) => Lexicon`, for terms per target. Proposals never change the
text, and a lexicon that throws gives none; it is asked only while someone listens.

## The rest of the device

`ohi.dictations()`, `ohi.onDictations()`, `ohi.kept()`, `ohi.purge(id)`, `ohi.storageState()`,
`ohi.rotateKey()`, `ohi.stats()`, `ohi.signOut({ discard })` (refused with `unsentKept` while
sound is not sent) and `ohi.close()` are shruti-browser's.
