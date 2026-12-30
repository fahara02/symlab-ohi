// A minimal Ohi binding: identify a ticket, authorise by target, store commits once, keep the
// sound. Replace the in-memory parts with your own database and archive.
import { createServer } from "node:http";
import { hooksHandler, AdminClient, Committer, soundSink, fileArchive } from "@fhr-den/ohi-host";

const tickets = new Map(); // ticket -> { principal, onBehalfOf, tenant }, single use
const hooks = hooksHandler({
  token: process.env.OHI_HOOK_TOKEN,
  identify: async ({ token }) => {
    const who = tickets.get(token);
    tickets.delete(token);
    return who ?? null;
  },
  authorise: async ({ tenant, target }) => {
    if (target.kind === "open") return target.profile === "dictation";
    return { allow: tenant !== null }; // look the dictation up and check consent here
  },
});
const sink = soundSink({
  token: process.env.OHI_HOOK_TOKEN,
  keep: fileArchive({ folder: "/var/lib/office-notes/sound" }), // or smritiArchive({ ... })
});
createServer((request, response) => {
  const handler = request.url === "/hooks/sound" ? sink : hooks;
  return handler(request, response);
}).listen(3000);

const admin = new AdminClient({ url: "http://127.0.0.1:7710", token: process.env.OHI_ADMIN_TOKEN });
const lastSeqs = new Map(); // in your database, written with the lines in one transaction
new Committer({
  admin,
  lastSeq: async (dictationId) => lastSeqs.get(dictationId) ?? 0,
  storeBatch: async (events, marker) => {
    for (const { dictationId, seq, view } of events) console.log(dictationId, seq, view.kind);
    lastSeqs.set(marker.dictationId, marker.seq);
  },
}).run({ onError: (error) => console.error(error.message) });
