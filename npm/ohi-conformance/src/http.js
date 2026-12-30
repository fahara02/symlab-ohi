// How the kit talks to a binding: JSON and raw posts with a deadline, each answer read once and
// timed. A binding given in process (handlers) is served on a loopback port first, so every
// check goes through real HTTP, as the hub's calls do.

import { createServer } from "node:http";

/** The answer to one call: `{ status, json, ms }`; status 0 when the binding was not reached. */
export async function call(url, { method = "POST", headers = {}, body, timeoutMs = 5000 } = {}) {
  const started = performance.now();
  try {
    const response = await fetch(url, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "manual",
    });
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: response.status, json, ms: performance.now() - started };
  } catch (error) {
    return { status: 0, json: null, ms: performance.now() - started, error: error.message };
  }
}

/** A JSON post with the hub's token (or the token given, or none for null). */
export function postJson(url, value, token, headers = {}) {
  const auth = token ? { authorization: `Bearer ${token}` } : {};
  const body = typeof value === "string" ? value : JSON.stringify(value);
  return call(url, { headers: { "content-type": "application/json", ...auth, ...headers }, body });
}

/** Serves `handler` on 127.0.0.1; resolves with `{ url, close }`. */
export async function serveHandler(handler) {
  const server = createServer((request, response) => {
    Promise.resolve(handler(request, response)).catch(() => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(resolve);
      }),
  };
}

/** Waits until `ready()` resolves truthy, checking every 50 ms; false after `ms`. */
export async function until(ready, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await ready()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return Boolean(await ready());
}
