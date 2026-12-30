// The demo page and the browser modules it uses, served from this repository's node_modules with
// no bundler: a bare import of a Symlab package is rewritten to its served address, so the page
// and the workers (which no import map reaches) load the same files.

import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const PAGE = path.join(here, "page");
const MODULES = path.resolve(here, "..", "..", "node_modules", "@fhr-den");

/** The packages the page may load, and each one's entry. */
export const PACKAGES = {
  "ohi-browser": "index.js",
  "symlab-shruti-browser": "index.js",
  "symlab-shruti-client": "index.js",
  "symlab-ison": "dist/index.js",
};

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

/** `from "@fhr-den/<name>"` to `from "/m/<name>/<entry>"`, for the packages above. */
export function rewriteImports(source) {
  return source.replace(
    /(from\s*|import\s*\(\s*)(["'])@fhr-den\/([a-z-]+)\2/g,
    (whole, lead, quote, name) => {
      const entry = PACKAGES[name];
      return entry ? `${lead}${quote}/m/${name}/${entry}${quote}` : whole;
    },
  );
}

/** The file an address names, or null when it names nothing the page may have. */
export async function fileFor(address) {
  const where = decodeURIComponent(address.split("?")[0]);
  if (where.includes("\0") || where.split("/").includes("..")) return null;
  if (where === "/" || where === "/index.html") return path.join(PAGE, "index.html");
  const match = /^\/m\/([a-z-]+)\/(.+)$/.exec(where);
  if (match) {
    if (!(match[1] in PACKAGES) || !match[2].endsWith(".js")) return null;
    const root = await realpath(path.join(MODULES, match[1])).catch(() => null);
    return root ? path.join(root, match[2]) : null;
  }
  const file = path.join(PAGE, where);
  return file.startsWith(PAGE + path.sep) ? file : null;
}

/** Serves the page and the modules; 404 for anything else. */
export async function serveStatic(request, response) {
  if (request.method !== "GET" && request.method !== "HEAD") return end(response, 405);
  const file = await fileFor(request.url);
  if (!file) return end(response, 404);
  let body;
  try {
    body = await readFile(file);
  } catch {
    return end(response, 404);
  }
  const type = TYPES[path.extname(file)] ?? "application/octet-stream";
  if (type.startsWith("text/javascript")) body = Buffer.from(rewriteImports(body.toString("utf8")));
  response.writeHead(200, { "content-type": type, "cache-control": "no-store" });
  response.end(request.method === "HEAD" ? undefined : body);
}

function end(response, status) {
  response.writeHead(status);
  response.end();
}
