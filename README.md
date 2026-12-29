# Ohi

A pre-wired speech stack built from the Symlab libraries. A project adds only its own host binding, five hooks over
HTTP, and gets live dictation and conversation capture with no lost sound.

Not certified; no claim of compliance with any standard.

| Part | What it is | Pinned |
|---|---|---|
| Ohi server | Shruti's hub (`shruti-server`), configured by `presets/server.toml` and the profiles in `presets/profiles/` | Shruti 1.1.0-rc.3 |
| Browser SDK | `@fhr-den/symlab-shruti-browser`: one dictation shared by every tab, sound kept sealed on the device | 1.1.0-rc.3 |
| Capture | `@fhr-den/symlab-ison` | 1.3 |
| Host SDK | `@fhr-den/ohi-host` (this repository): hooks, admin client, exactly-once committer, sound sink | 0.1.0-rc.1 |

## The host binding

The hub calls the host; the host calls the hub. The contract is Shruti's `docs/host-api.md`:

1. **identify**(ticket) → principal, person, tenant.
2. **authorise**(caller, target) → allow, or a reason. The target is typed: `open` (profile and role) or `dictation`.
3. **vocabulary**(dictation) → key terms, for the recognisers.
4. **commit**: the committer pulls committed events and stores each once (by dictation and seq), then acks.
5. **archive**: the sound sink keeps each heard part's sound and only then answers 2xx.

`examples/binding.js` is a complete minimal binding.
