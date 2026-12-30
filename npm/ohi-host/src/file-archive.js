// A sound archive adapter on the local filesystem: each part's WAV and a small JSON record of its
// names, written to a temporary file, synced, then renamed into place (and the folder synced), so
// "kept" is only said of bytes that are on disk. Idempotent: a part already there with the same
// digest is kept again at once.

import { createHash } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { wavBytes } from "./sound.js";

const SAFE = /^[A-Za-z0-9_-]{1,64}$/;

/** A folder name for a dictation id: itself when plain, else a digest of it. */
export function folderOf(dictationId) {
  if (SAFE.test(dictationId)) return dictationId;
  return `h-${createHash("sha256").update(dictationId).digest("hex").slice(0, 32)}`;
}

async function writeSynced(path, bytes) {
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
  const handle = await open(temporary, "w", 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

async function syncFolder(folder) {
  let handle;
  try {
    handle = await open(folder, "r");
    await handle.sync();
  } catch {
    // Some systems cannot sync a folder (Windows); the files themselves are synced.
  } finally {
    await handle?.close();
  }
}

async function sameDigest(path, digest) {
  try {
    return JSON.parse(await readFile(path, "utf8")).sha256 === digest;
  } catch {
    return false;
  }
}

/**
 * `fileArchive({ folder, gone? })`: an adapter for `soundSink`. Parts go to
 * `<folder>/<dictation>/<part>-<sha256>.wav`, each with a `.json` record beside it (names,
 * digests, traceparent, when kept). `gone(part)` may say a part is not wanted (resolve true):
 * it is then not written and the sink answers 410. `keep(meta, wav)` resolves with 204 or 410.
 * `has(part)` tells whether a part is kept.
 */
export function fileArchive({ folder, gone } = {}) {
  if (typeof folder !== "string" || folder === "") throw new TypeError("folder is required");
  const paths = (part) => {
    const dir = join(folder, folderOf(part.dictationId));
    const base = join(dir, `${part.part}-${part.sha256}`);
    return { dir, wav: `${base}.wav`, record: `${base}.json` };
  };
  return {
    async keep(part, wav) {
      if (gone && (await gone(part))) return 410;
      const where = paths(part);
      if (await sameDigest(where.record, part.sha256)) return 204;
      const bytes = await wavBytes(wav);
      await mkdir(where.dir, { recursive: true });
      await writeSynced(where.wav, bytes);
      const record = {
        dictationId: part.dictationId,
        part: part.part,
        partStart: part.partStart,
        sha256: part.sha256,
        soundSha256: part.soundSha256,
        tenant: part.tenant,
        onBehalfOf: part.onBehalfOf,
        traceparent: part.traceparent,
        bytes: bytes.length,
        keptAtMs: Date.now(),
      };
      await writeSynced(where.record, JSON.stringify(record));
      await syncFolder(where.dir);
      return 204;
    },
    has(part) {
      return sameDigest(paths(part).record, part.sha256);
    },
  };
}
