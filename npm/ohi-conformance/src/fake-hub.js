// A stand-in for the hub's admin listener, for the committer checks: it gives committed events
// after each dictation's acked seq (oldest first, at most `max`), reports each once, takes acks
// and the duplicates report, and can drop acks to force a redelivery, as a lost answer would.

import { createServer } from "node:http";
import { randomBytes } from "node:crypto";

export class FakeHub {
  constructor({ token = `fake-admin-${randomBytes(12).toString("hex")}` } = {}) {
    this.token = token;
    this.events = [];
    this.reports = [];
    this.acked = new Map();
    this.dropAcks = 0;
    this.acksSeen = 0;
    this.pulls = 0;
    this.duplicates = { refused: 0, passed: 0 };
    this.server = null;
  }

  /** Adds committed events (`{ dictationId, seq, event, ... }`) and reports to give. */
  load({ events = [], reports = [] }) {
    this.events.push(...events);
    this.reports.push(...reports);
  }

  /** The events not yet acked. */
  waiting() {
    return this.events.filter((c) => c.seq > (this.acked.get(c.dictationId) ?? 0));
  }

  /** True once every event loaded is acked. */
  allAcked() {
    return this.waiting().length === 0;
  }

  async start() {
    this.server = createServer((request, response) => {
      this.handle(request, response).catch(() => {
        if (!response.headersSent) response.writeHead(500);
        response.end();
      });
    });
    await new Promise((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${this.server.address().port}`;
    return this;
  }

  async stop() {
    if (!this.server) return;
    this.server.closeAllConnections?.();
    await new Promise((resolve) => this.server.close(resolve));
    this.server = null;
  }

  async handle(request, response) {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const answer = (status, value) => {
      const body = value === undefined ? "" : JSON.stringify(value);
      response.writeHead(status, { "content-type": "application/json" });
      response.end(body);
    };
    if (request.headers.authorization !== `Bearer ${this.token}`) return answer(401);
    const url = new URL(request.url, "http://hub.test");
    const route = `${request.method} ${url.pathname}`;
    if (route === "GET /v1/admin/commits") return this.pull(url, answer);
    const body = raw ? JSON.parse(raw) : {};
    if (route === "POST /v1/admin/commits/ack") {
      this.acksSeen += 1;
      if (this.dropAcks > 0) {
        this.dropAcks -= 1;
        return answer(204);
      }
      for (const { dictationId, seq } of body.acks ?? []) {
        this.acked.set(dictationId, Math.max(this.acked.get(dictationId) ?? 0, seq));
      }
      return answer(204);
    }
    if (route === "POST /v1/admin/duplicates") {
      this.duplicates.refused += body.refused ?? 0;
      this.duplicates.passed += body.passed ?? 0;
      return answer(204);
    }
    return answer(404, { problem: "not in the fake hub", path: url.pathname });
  }

  async pull(url, answer) {
    this.pulls += 1;
    const max = Math.max(1, Math.min(Number(url.searchParams.get("max") ?? 200), 1000));
    const waitMs = Math.min(Number(url.searchParams.get("waitMs") ?? 0), 500);
    if (this.waiting().length === 0 && this.reports.length === 0 && waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    const commits = [...this.reports.splice(0), ...this.waiting()].slice(0, max);
    return answer(200, { commits });
  }
}
