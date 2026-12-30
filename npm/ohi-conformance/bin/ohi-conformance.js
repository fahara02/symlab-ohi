#!/usr/bin/env node
// npx ohi-conformance <url> [options]: runs the Ohi conformance kit against a running binding.
// Exits 0 when no check fails, 1 when one does, 2 for a usage problem.

import { parseArgs } from "node:util";
import { formatResults, runConformance } from "../index.js";

const USAGE = `usage: ohi-conformance <url> [options]

  <url>                   the binding's base address (http://127.0.0.1:3000)
  --token <t>             the hub's hook token (default: $OHI_HOOK_TOKEN)
  --sound-token <t>       the sound sink's token (default: the hook token)
  --hooks-path <p>        where the hooks are (default /hooks)
  --sound-path <p>        where the sound sink is (default /hooks/sound); "none" for no sink
  --probe <url>           the binding's conformance probe (tickets, kept, traces, committer)
  --tickets <a,b,c>       fresh single-use tickets (three), when there is no probe
  --open <profile>        a profile the binding allows the first ticket's caller to open
  --hub-timeout-ms <ms>   the hub's hook timeout (default 2000)
  --json                  print the results as JSON`;

function fail(message) {
  console.error(`${message}\n\n${USAGE}`);
  process.exit(2); // nothing is open yet
}

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: {
      token: { type: "string" },
      "sound-token": { type: "string" },
      "hooks-path": { type: "string" },
      "sound-path": { type: "string" },
      probe: { type: "string" },
      tickets: { type: "string" },
      open: { type: "string" },
      "hub-timeout-ms": { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean" },
    },
  });
} catch (error) {
  fail(error.message);
}
const { values, positionals } = parsed;
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
if (positionals.length !== 1 || !/^https?:\/\//.test(positionals[0]))
  fail("give the binding's url");
const token = values.token ?? process.env.OHI_HOOK_TOKEN ?? null;
const tickets = (values.tickets ?? "").split(",").filter(Boolean);
if (!values.probe && tickets.length < 3) fail("give --probe, or at least three --tickets");

const binding = {
  url: positionals[0],
  token,
  soundToken: values["sound-token"],
  hooksPath: values["hooks-path"],
  soundPath: values["sound-path"] === "none" ? null : values["sound-path"],
  probe: values.probe,
};
if (!values.probe) {
  binding.ticket = async () => {
    const next = tickets.shift();
    if (!next) throw new Error("out of tickets: give more with --tickets");
    return next;
  };
}
if (values.open) binding.openProfile = values.open;

try {
  const outcome = await runConformance(binding, {
    hubTimeoutMs: values["hub-timeout-ms"] ? Number(values["hub-timeout-ms"]) : undefined,
  });
  console.log(values.json ? JSON.stringify(outcome, null, 2) : formatResults(outcome));
  process.exitCode = outcome.pass ? 0 : 1;
} catch (error) {
  // The kit could not run (the binding unreachable, the probe refusing): the binding fails.
  console.error(`ohi-conformance: ${error.message}`);
  process.exitCode = 1;
}
