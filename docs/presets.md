# Presets

Ohi's presets pin Shruti 1.1.0-rc.9. `presets/server.toml` is the Ohi server's config; each file
of `presets/profiles/` adds one profile, and `@fhr-den/ohi-browser` has the matching cut policy
under the same preset name. Copy the server file, append the profiles you use, set the addresses
and environment names, and check it before every deploy:

```sh
cat presets/server.toml presets/profiles/dictation.toml presets/profiles/conversation.toml > ohi.toml
shruti-server --config ohi.toml --check-config
```

The end-to-end test `npm/ohi-browser/test/presets.e2e.test.js` runs that check on the server file
alone, with each profile and with all of them, against the pinned `shruti-server`.

## The server: `presets/server.toml`

| Section | What it sets |
|---|---|
| `[server]` | The listener behind your gateway; `allowed_origins` for your pages; `metrics_address` for `/metrics`, `/healthz` and `/readyz`; `drain_grace_seconds = 20` |
| `[hub]` | `takeover = "explicit"`: the speaker moves only on "Use it here" |
| `[journal]` | Files on their own volume; `expiry_seconds = 120` |
| `[authorise]` | The host's identify, authorise and vocabulary hooks, with the hook token |
| `[admin]` | The host's admin listener (commits, grants), the sound spool for forwarded sound |
| `[nadi]` | A bounded `site` label on the budget series; the OTLP export is there, commented out |
| `[recognisers.*]` | Setu's router `accurate` over two routes to one model, an audio model and an on-box worker, each metered member with seconds a day, `skip_silent = true`; `live`, a streaming recogniser for live words with its own daily budget |

**Drain and readiness.** On SIGTERM (a deploy) or `POST /v1/admin/drain`, `/readyz` turns 503 at
once, new sessions are refused as `draining`, every session gets `goAway` and comes back after
`retryAfterMs` with its kept sound, and hearings under way get `drain_grace_seconds` to end. Give
your supervisor's stop timeout at least that much more. ohi-browser shows the pause as `draining`.

**Handover.** With `takeover = "explicit"` and a browser of Shruti 1.1, a speaker that is taken
over first sends the rest of its sound; the hub waits a fixed 1.5 s for it. A speaker that does
not leave in time (offline, frozen) has its open part and up to three after it held for
`expiry_seconds`, beside the journal, so a restart of the hub keeps the hold too; it sends them
when it comes back. ohi-browser shows `handingOver`, then `replaced`.

**Budgets.** `daily_seconds` per metered member and `tenant_daily_seconds` per tenant keep the
spend bounded; with a budget spent the part goes to the on-box member, and with nothing left the
hub keeps it and asks again later. `skip_silent` answers a part with no speech-like sound empty,
without a paid call.

## The profiles

| Preset (ohi-browser) | Profile | File | For |
|---|---|---|---|
| `dictation` | `dictation` | `profiles/dictation.toml` | One person dictating a note; live words; sound kept on the device until the hub has it |
| `conversation` | `conversation` | `profiles/conversation.toml` | A meeting in a room; longer parts; labels for who speaks; sound forwarded to the host's archive |
| `hold-to-talk` | `hold` | `profiles/hold-to-talk.toml` | Short commands said while a key is held |

### Cut policies

The browser cuts (shruti-browser's `cutting`), with the same detector as the hub. Values in ms.

| Preset | minPart | breath | longPause | softMax | hardMax | gap | lookBack | voicedRule |
|---|---|---|---|---|---|---|---|---|
| dictation | 1500 | 650 | 1000 | 6500 | 8000 | 200 | 300 | any |
| conversation | 6000 | 700 | 1200 | 12000 | 15000 | 200 | 300 | share, leadIn 100 |
| hold-to-talk | 200 | 2000 | 3000 | 25000 | 30000 | 400 | 0 | any |

- **dictation**: the first part ends at the first natural pause after 1.5 s; a part that reaches
  8 s is cut at the quietest moment of its last 300 ms. `voicedRule` stays `any`, so a short "no"
  alone is heard with the word list.
- **conversation**: a room is quiet for long stretches. `voicedRule: "share"` merges silence into
  few unvoiced parts (cut at 15 s, or 100 ms before a voice starts) instead of one part every six
  seconds; with the profile's `hearUnvoiced = "skip"` and the router's `skip_silent`, silence
  costs no recogniser call. Labels (`dictation.label("speaker-a")`) cut the open part and mark
  the parts after it.
- **hold-to-talk**: letting go stops the capture, which cuts where the sound ends; the policy only
  bounds a long hold.

A host may pass its own preset: `preset: { profile: "notes", role: "speaker", cutting: { … } }`,
or `cutting: "engine"` for a profile the hub cuts itself.
