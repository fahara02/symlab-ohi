# @fhr-den/ohi-host

The host binding of [Ohi](https://github.com/fahara02/symlab-ohi): everything a project needs on its
server side to run on the Ohi speech stack, over the hub's HTTP contract.

- `hooksHandler`: a plain `(req, res)` handler for identify, authorise (typed target) and
  vocabulary, usable from `http.createServer` or Express.
- `Committer`: exactly-once storage by dictation and seq; your `storeBatch(events, marker)` runs in
  one transaction and the ack follows only after it resolves.
- `AdminClient`: open, dictations, grant, revoke, end, drain, with typed `refused` and
  `unavailable` failures.
- `soundSink`: keeps each heard part's sound (filesystem or Smriti) before answering 204 or 410;
  digests are checked before your callback.
- Nadi helpers (device stats, alerts, trace context) and optional Nighantu term matching.

Node.js 22 or newer, built-ins only, ESM with types. See
[docs/host.md](https://github.com/fahara02/symlab-ohi/blob/main/docs/host.md).

Not certified; no claim of compliance with any standard. MIT licence.
