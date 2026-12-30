# Ohi: design

Ohi is the shortest way from "we want people to dictate into our forms" to a stack that does it
without losing a word. It adds no speech engine. It takes four Symlab libraries that each do one
thing well, fixes how they are joined, and leaves the host one small, testable surface: its
binding.

This document says what the layers are and why they are cut where they are.

## Goals, in order

1. **Nothing heard is lost, nothing is stored twice.** Every heard part either reaches the host's
   database and archive exactly once, or is visibly missing.
2. **The host's data stays the host's.** Ohi never reads or writes the host's database. People,
   permissions, vocabulary and storage are decided by the host, through calls it answers.
3. **A host writes little, and can prove it is right.** The binding is a handful of HTTP hooks over
   a fixed contract, with a conformance suite that checks it.
4. **Each layer can be replaced alone.** A different recogniser, a different archive or a different
   page framework changes one layer and no other.

## The layers

```text
  browser                     the host's network                         the host
 ┌──────────────────┐        ┌──────────────────────────┐        ┌──────────────────────────┐
 │ page             │        │ Ohi server               │        │ host binding             │
 │  └ ohi-browser   │ ─────▶ │  shruti-server (the hub) │ ─────▶ │  ohi-host: hooks,        │
 │     └ shruti-    │ live   │  + presets/              │ hooks  │  committer, sound sink   │
 │       browser    │ sound  │                          │ ◀───── │                          │
 │       └ Ison     │        │  journal, sound spool,   │ admin  │  the host's database     │
 │         capture  │        │  recognisers             │        │  archive (Smriti)        │
 └──────────────────┘        └──────────────────────────┘        └──────────────────────────┘
```

### The hub: Shruti's `shruti-server`

The hub runs every dictation: it takes the sound parts from the browser, asks the recognisers,
places the words, and commits events in order. It holds a dictation only until the host has it,
in a journal of its own, and keeps each part's sound in a spool until the host's sink has kept it.

**Why a hub of its own, and why Shruti's unchanged.** Dictation state (which part was heard, by
whom, what was placed where, what is still in doubt) must live in one place that outlasts a tab,
a device and a restart, and it must be the same code that Shruti tests with its simulator and its
guarantees. Ohi configures the hub (`presets/server.toml`, `presets/profiles/`) and never forks
it, so every Shruti fix reaches Ohi by a version step. The pinned version is `config.shruti` in
the root `package.json`, and the end-to-end tests run against exactly that server.

### The host binding: `@fhr-den/ohi-host`

The hub calls the host for what only the host knows, and the host calls the hub's admin listener
for what only the hub has:

- **hooks** the hub calls: `identify` a single-use ticket, `authorise` a typed target (`open` a
  profile, or a `dictation`), and give the `vocabulary` of a dictation;
- **the committer**, which pulls committed events, stores each once by dictation and sequence
  number in the host's own transaction, and acks only after that;
- **the sound sink**, which receives each part's sound, checks its hash, archives it, and answers
  2xx only once it is kept;
- **the admin client**, for opening and ending dictations and granting roles.

**Why the host pulls instead of the hub pushing.** A push needs the host to be up when the hub
commits, and to deduplicate retries itself. Pulling with an ack after the host's own commit gives
exactly-once with nothing but a stored marker per dictation, and a host that was down simply
catches up. The sink is the exception because sound is large and the hub must free its spool:
there the hub pushes, and the 2xx after archiving is the ack.

**Why typed targets.** An authorisation that receives a free-form "action" invites a host to say
yes to things it did not foresee. A target is either opening a profile or reaching an existing
dictation, each with a role; anything else is not a target, and the hooks answer no.

**Why a conformance suite.** The contract is small, but its edges (a ticket that works twice, a
hook that skips the hub's token, a sink that answers before it has kept the sound) fail silently
and late. `@fhr-den/ohi-conformance` calls a binding's endpoints as the hub does and names each
edge it finds wrong, so a host learns it before its people do.

### The browser: `@fhr-den/ohi-browser`

One call sets up Shruti's browser SDK for the page: a dictation per target, shared by every tab
of the same person, with a cut policy from a named preset and a plain message for every state.
Shruti's browser SDK in turn runs Ison's capture in a worklet and keeps unsent sound sealed on the
device with the person's key until the hub confirms it.

**Why a thin entry over Shruti's SDK.** What makes browser capture hard (one microphone across
tabs, a speaker replaced by another device, going offline mid-sentence, a lost microphone) is
solved once in Shruti's SDK and tested there against the real hub. Ohi adds only what every host
otherwise writes by hand: getting a ticket and the target's dictation from the host's own server,
choosing a preset, and saying the state in words. It is headless, so it fits any page framework.

### The archive: Symlab Smriti

The sound sink hands each part to the host's archive. Smriti is the archive Ohi is built for: it
keeps files across places that each fail (a server folder, an object store, a disk in a drawer)
and gives a receipt only when a file is really safe. The sink answers the hub after that receipt,
so the hub frees its spool only for sound that is kept.

**Why the archive is behind the host, not the hub.** Where sound is kept, for how long, and who may
read it are the host's decisions. Behind the sink, a host can use Smriti, another store, or none
(a profile that keeps no sound), without the hub knowing.

## Compatibility

The layers are released on their own, so the order of updates matters: the hub first, then the
browser packages. A browser package newer than its hub says things the hub refuses, and the
browser SDK's bridge options turn those off until every hub is updated. The README lists them.

## What Ohi does not do

- It does not recognise speech itself or choose a provider for the host; the presets are a
  starting point, and the recognisers are configured in the hub.
- It does not store text or sound; the host does.
- It does not claim more than its tests show. Not certified; no claim of compliance with any
  standard.
