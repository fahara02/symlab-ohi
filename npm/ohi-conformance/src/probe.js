// A binding's conformance probe: one endpoint, served by the binding only while it is tested,
// through which the kit asks for what it cannot see from outside. Each op is a JSON post; an op
// the binding does not offer (any answer other than 200) turns its checks into skips.
//
//   { op: "ticket" }                              → { ticket }   a fresh single-use ticket
//   { op: "kept", dictationId, part, sha256 }     → { kept, traceparent }
//   { op: "traces" }                              → { traceparents: [...] } seen by the hooks
//   { op: "stored", dictationId }                 → { events: [{ seq, traceparent? }] }
//   { op: "committer", action: "start" | "stop", adminUrl?, adminToken? } → {}

import { postJson } from "./http.js";

/** The binding's functions, from a probe URL; each resolves null when the op is not offered. */
export function probeBinding(url, token) {
  const ask = async (body) => {
    const answer = await postJson(url, body, token);
    return answer.status === 200 ? (answer.json ?? {}) : null;
  };
  return {
    async ticket() {
      const answer = await ask({ op: "ticket" });
      if (typeof answer?.ticket !== "string") throw new Error("the probe gave no ticket");
      return answer.ticket;
    },
    kept: async (names) => ask({ op: "kept", ...names }),
    traces: async () => (await ask({ op: "traces" }))?.traceparents ?? null,
    stored: async (dictationId) => (await ask({ op: "stored", dictationId }))?.events ?? null,
    committer: {
      async start({ adminUrl, adminToken }) {
        const answer = await ask({ op: "committer", action: "start", adminUrl, adminToken });
        if (answer === null) throw new Error("the probe cannot start the committer");
      },
      async stop() {
        await ask({ op: "committer", action: "stop" });
      },
    },
    /** Which ops the probe offers, asked once with harmless calls. */
    async offers() {
      const traces = await ask({ op: "traces" });
      const stored = await ask({ op: "stored", dictationId: "conformance-probe" });
      const kept = await ask({
        op: "kept",
        dictationId: "conformance-probe",
        part: 0,
        sha256: "0",
      });
      return { traces: traces !== null, stored: stored !== null, kept: kept !== null };
    },
  };
}
