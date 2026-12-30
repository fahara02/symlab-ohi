// `npm run demo`: the whole Ohi stack on this machine. It writes the demo's server config with
// its ports and folders, starts shruti-server on it (SHRUTI_SERVER, else `shruti-server` on the
// PATH), starts the binding (which also serves the page), and stops both on Ctrl-C.
//
//   node examples/demo/run.js            start, then open the address it prints
//   node examples/demo/run.js --check    only check the config (shruti-server --check-config)

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startBinding } from "./binding.js";

const here = path.dirname(fileURLToPath(import.meta.url));

/** The demo's config for these ports and this data folder (the template's own are replaced). */
export async function demoConfig({ hubPort, adminPort, bindingPort, dataDir }) {
  const template = await readFile(path.join(here, "server.toml"), "utf8");
  const folder = (name) => JSON.stringify(path.join(dataDir, name).split(path.sep).join("/"));
  return template
    .replaceAll("127.0.0.1:7700", `127.0.0.1:${hubPort}`)
    .replaceAll("127.0.0.1:7710", `127.0.0.1:${adminPort}`)
    .replaceAll(":3000", `:${bindingPort}`)
    .replace('".data/journal"', folder("journal"))
    .replace('".data/spool"', folder("spool"));
}

function reachable(port) {
  return new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
  });
}

/** A port no one listens on now. */
export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/**
 * Starts the hub and the binding. `o`: { binary, dataDir, hubPort, adminPort, bindingPort, log }.
 * Resolves with `{ hubUrl, binding, config, stop() }`.
 */
export async function startDemo(o = {}) {
  const binary = o.binary ?? process.env.SHRUTI_SERVER ?? "shruti-server";
  const dataDir = o.dataDir ?? path.join(here, ".data");
  const ports = {
    hubPort: o.hubPort ?? 7700,
    adminPort: o.adminPort ?? 7710,
    bindingPort: o.bindingPort ?? 3000,
  };
  const log = o.log ?? (() => {});
  await mkdir(dataDir, { recursive: true });
  const file = path.join(dataDir, "server.toml");
  const config = await demoConfig({ ...ports, dataDir });
  await writeFile(file, config);
  const tokens = {
    OHI_HOOK_TOKEN: randomBytes(16).toString("hex"),
    OHI_ADMIN_TOKEN: randomBytes(16).toString("hex"),
  };
  // The binding first: the hub's hooks call it from the first session on.
  const binding = await startBinding({
    port: ports.bindingPort,
    adminUrl: `http://127.0.0.1:${ports.adminPort}`,
    adminToken: tokens.OHI_ADMIN_TOKEN,
    hookToken: tokens.OHI_HOOK_TOKEN,
    soundDir: path.join(dataDir, "sound"),
    log,
  });
  let stderr = "";
  const hub = spawn(binary, ["--config", file], {
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, ...tokens },
  });
  hub.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-8_000);
  });
  const stop = async () => {
    if (hub.exitCode === null) {
      const gone = new Promise((resolve) => hub.once("exit", resolve));
      hub.kill("SIGTERM"); // the hub drains, then ends
      await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, 8_000))]);
      if (hub.exitCode === null) hub.kill("SIGKILL");
    }
    await binding.close();
  };
  for (let i = 0; i < 300; i++) {
    if (hub.exitCode !== null) {
      await binding.close();
      throw new Error(`shruti-server ended at start (${hub.exitCode}): ${stderr.slice(-2_000)}`);
    }
    if ((await reachable(ports.hubPort)) && (await reachable(ports.adminPort))) {
      binding.startCommitter();
      return {
        hubUrl: `http://127.0.0.1:${ports.hubPort}`,
        binding,
        config,
        file,
        stop,
        stderr: () => stderr,
      };
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await stop();
  throw new Error(`shruti-server did not listen within 30 s: ${stderr.slice(-2_000)}`);
}

/** `shruti-server --check-config` on the demo's config; resolves with its exit code and output. */
export async function checkDemo({
  binary = process.env.SHRUTI_SERVER ?? "shruti-server",
  dataDir,
} = {}) {
  const folder = dataDir ?? path.join(here, ".data");
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, "server.toml");
  await writeFile(
    file,
    await demoConfig({ hubPort: 7700, adminPort: 7710, bindingPort: 3000, dataDir: folder }),
  );
  const env = {
    ...process.env,
    OHI_HOOK_TOKEN: "demo-hook-token-0123456789",
    OHI_ADMIN_TOKEN: "demo-admin-token-0123456789",
  };
  const run = spawnSync(binary, ["--config", file, "--check-config"], { env, encoding: "utf8" });
  return { status: run.status, output: `${run.stdout ?? ""}${run.stderr ?? ""}`, error: run.error };
}

async function main() {
  if (process.argv.includes("--check")) {
    const checked = await checkDemo();
    if (checked.error) throw checked.error;
    process.stdout.write(checked.output);
    process.exitCode = checked.status ?? 1;
    return;
  }
  const demo = await startDemo({ log: (line) => console.log(line) });
  console.log(`Ohi demo: open ${demo.binding.url} (hub ${demo.hubUrl}). Ctrl-C stops it.`);
  let stopping = false;
  const end = async () => {
    if (stopping) process.exit(1);
    stopping = true;
    await demo.stop();
    process.exit(0);
  };
  process.on("SIGINT", end);
  process.on("SIGTERM", end);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
