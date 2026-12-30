// A minimal Ohi binding: identify a ticket, authorise by target, store commits once, archive
// sound. Replace the in-memory parts with your own database and archive.
import { createServer } from "node:http";
import { hooksHandler, AdminClient, Committer, soundSink } from "@fhr-den/ohi-host";

const tickets = new Map(); // ticket -> { principal, onBehalfOf, tenant }, single use
const hooks = hooksHandler({
  token: process.env.OHI_HOOK_TOKEN,
  identify: async (ticket) => {
    const who = tickets.get(ticket);
    tickets.delete(ticket);
    return who ?? null;
  },
  authorise: async (caller, target) => {
    if (target.kind === "open") return target.profile === "dictation";
    return { allow: true }; // look the dictation up and check consent here
  },
});
const sink = soundSink({ token: process.env.OHI_HOOK_TOKEN, archive: async (part) => "kept" });
createServer((request, response) => {
  const handler = request.url === "/hooks/sound" ? sink : hooks;
  return handler(request, response);
}).listen(3000);

const admin = new AdminClient({ url: "http://127.0.0.1:7710", token: process.env.OHI_ADMIN_TOKEN });
const markers = new Map();
new Committer({
  admin,
  marker: { get: async (id) => markers.get(id) ?? 0, set: async (id, seq) => markers.set(id, seq) },
  store: async (commit) => {
    console.log(commit.dictationId, commit.seq, commit.event.kind);
  },
}).run({ onError: (error) => console.error(error.message) });
