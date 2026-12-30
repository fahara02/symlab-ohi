# @fhr-den/ohi-conformance

The conformance kit of [Ohi](https://github.com/fahara02/symlab-ohi): the checks every host binding
must pass (hooks, sound sink, exactly-once committer), run the way the Ohi server calls a binding.

```sh
npx ohi-conformance http://127.0.0.1:8080
```

It runs against a binding's URL or in process from a test. Each check has an id (H01 to H13,
S01 to S09, C01 to C05) and says what failed. See
[docs/conformance.md](https://github.com/fahara02/symlab-ohi/blob/main/docs/conformance.md).

Node.js 22 or newer, built-ins only. Not certified; no claim of compliance with any standard.
MIT licence.
