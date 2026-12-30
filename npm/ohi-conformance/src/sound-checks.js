// The checks of the sound sink, posting parts exactly as the hub's forward_sound does: the
// token, keeping before 2xx, the same part posted again, both digests, and the traceparent.

import { createHash, randomBytes } from "node:crypto";
import { call } from "./http.js";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const ok = (status) => (status >= 200 && status < 300) || status === 410;

/** A small WAV: PCM16 mono at 16 kHz, a 44-byte header, random samples. */
export function conformanceWav(samples = 800) {
  const pcm = randomBytes(samples * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return { wav: Buffer.concat([header, pcm]), pcm };
}

/** Runs the sound checks against `binding.soundUrl`. */
export async function soundChecks(binding, who, { note, skip }) {
  const { soundUrl, soundToken } = binding;
  const { wav, pcm } = conformanceWav();
  const dictationId = `conformance-${randomBytes(6).toString("hex")}`;
  const trace = `00-${randomBytes(16).toString("hex")}-${randomBytes(8).toString("hex")}-01`;
  const names = { dictationId, part: 3, sha256: sha(wav), soundSha256: sha(pcm) };
  const post = (headers = {}, body = wav) =>
    call(soundUrl, {
      body,
      headers: Object.fromEntries(
        Object.entries({
          "content-type": "audio/wav",
          authorization: soundToken ? `Bearer ${soundToken}` : undefined,
          "shruti-dictation": dictationId,
          "shruti-part": "3",
          "shruti-part-start": "48000",
          "shruti-sha256": names.sha256,
          "shruti-sound-sha256": names.soundSha256,
          "shruti-tenant": who?.tenant ?? undefined,
          "shruti-onbehalfof": who?.onBehalfOf ?? undefined,
          traceparent: trace,
          ...headers,
        }).filter(([, v]) => v !== undefined && v !== null),
      ),
    });

  if (soundToken) {
    const none = await post({ authorization: undefined });
    const bad = await post({ authorization: `Bearer wrong-${randomBytes(12).toString("hex")}` });
    note(
      "S01",
      "the sound sink refuses a part without the hub's token (401)",
      none.status === 401 && bad.status === 401,
      [none.status, bad.status],
    );
  } else
    skip("S01", "the sound sink refuses a part without the hub's token", "no sound token given");

  const badWhole = await post({ "shruti-sha256": sha(Buffer.from("other")) });
  note(
    "S02",
    "a body whose Shruti-Sha256 does not match is refused, never kept",
    badWhole.status >= 400 && badWhole.status !== 410,
    badWhole.status,
  );
  const badSound = await post({ "shruti-sound-sha256": sha(Buffer.from("other")) });
  note(
    "S03",
    "samples whose Shruti-Sound-Sha256 does not match are refused, never kept",
    badSound.status >= 400 && badSound.status !== 410,
    badSound.status,
  );
  if (binding.kept) {
    const early = await binding.kept(names);
    note("S04", "nothing was kept from the refused posts", early?.kept !== true, early);
  } else skip("S04", "nothing was kept from the refused posts", "no way to read what is kept");

  const first = await post();
  note(
    "S05",
    "the sink keeps a part and answers 2xx (or 410 when not wanted)",
    ok(first.status),
    first.status,
  );
  if (binding.kept && first.status >= 200 && first.status < 300) {
    const kept = await binding.kept(names);
    note("S06", "the part was kept before the 2xx", kept?.kept === true, kept);
    note("S07", "the hub's traceparent reached the archive", kept?.traceparent === trace, {
      sent: trace,
      kept: kept?.traceparent ?? null,
    });
  } else {
    skip("S06", "the part was kept before the 2xx", "no way to read what is kept, or not 2xx");
    skip("S07", "the hub's traceparent reached the archive", "no way to read what is kept");
  }
  const again = await post();
  note(
    "S08",
    "the same part posted again is answered the same (idempotent)",
    again.status === first.status,
    [first.status, again.status],
  );
  const late = await post({ "shruti-part": "x" });
  note(
    "S09",
    "a part without a part number is refused",
    late.status >= 400 && late.status < 500,
    late.status,
  );
}
