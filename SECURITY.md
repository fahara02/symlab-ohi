# Security Policy

## Supported versions

| Version | Supported |
| ------- | --------- |
| 1.0.x (test builds `1.0.0-rc.N` until 1.0.0) | yes: fixes go into the next 1.0.x |
| 0.1.x | no: work in progress, never published |

## Reporting a vulnerability

Please report security issues privately through
[GitHub Security Advisories](https://github.com/fahara02/symlab-ohi/security/advisories/new) rather
than opening a public issue. A fault in the hub, the browser SDK, the capture or the archive
themselves belongs to that library's repository (`fahara02/symlab-shruti`, `fahara02/symlab-ison`,
`fahara02/symlab-smriti`); when you are not sure, report it here and we pass it on.

Include:

- the affected package and version, the Node.js version or the browser, and the pinned Shruti
  version;
- a minimal reproduction: the configuration, the calls or requests, and what the hub and the host
  sent each other;
- the expected and observed behaviour; and
- the possible impact, such as a hook that lets a call through without the hub's token, a ticket
  that works twice, an event stored twice or lost, or sound or text showing up where it should not.

Do not send real recordings or real dictated text. Marked test words show a leak just as well.

Reports are acknowledged as soon as possible and coordinated disclosure is preferred. Security
fixes are noted in the changelog without exploit details before a fix is available.

## What Ohi relies on

- **The hooks trust only the hub.** Every hook call carries the hub's token; `@fhr-den/ohi-host`
  refuses a call without it and answers no when the binding throws. Keep the token in the
  environment, never in a file in the repository, and make it long and random (the hub wants
  the admin token at least 16 characters long).
- **The admin listener is on the host's network only.** The committer and the sound spool use it;
  it must not be reachable from the browser or the internet. `presets/server.toml` restricts it to
  the host's address.
- **Tickets are single use and short-lived.** The host issues them from its own signed-in session;
  `identify` must refuse a ticket it has seen before.
- **Sound is answered only once kept.** The sound sink checks each part's hash and answers 2xx
  only after the archive has kept it, so the hub never forgets sound that is not safe.

## Private data

Dictated sound and text are private. Ohi keeps neither: the hub's journal holds a dictation until it
is committed or expires, the browser keeps unsent sound sealed with the signed-in person's key, and
the committed text and the archived sound are the host's. Where the host stores them, how long it
keeps them and who may read them is the host's decision and responsibility.

## Limits, stated openly

- No engine can promise that recognition is right. Shruti makes known doubt visible; it cannot find
  a mistake on which every recogniser agrees with confidence.
- What a cloud recogniser keeps is decided by that provider and the host's contract with it.
- Not certified; no claim of compliance with any standard.
