// End to end: a call's audio over the demo's real hub. Two participants' devices, each an
// emulated browser with Ohi, tap their own microphone tracks (a fake Ison capture of synthetic
// speech each); the second device also taps a third participant's remote track. Every phrase
// must carry its participant's label and be stored once. Needs SHRUTI_SERVER (shruti-server
// 1.1.1).

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createOhiWith } from "../src/ohi.js";
import { PRESETS } from "../src/presets.js";
import { freePort, startDemo } from "../../../examples/demo/run.js";
import { CallTrack, fakeIson, loadMaya, openTab } from "./maya-tab.js";

const SERVER = process.env.SHRUTI_SERVER;
const skip = SERVER ? false : "SHRUTI_SERVER is not set";
const CALL = { meeting: "e2e-call" };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${what}`);
}

let demo;
let maya;
let dataDir;

before(async () => {
  if (skip) return;
  dataDir = mkdtempSync(path.join(tmpdir(), "ohi-call-"));
  const [hubPort, adminPort, bindingPort] = [await freePort(), await freePort(), await freePort()];
  demo = await startDemo({ binary: SERVER, dataDir, hubPort, adminPort, bindingPort });
  maya = await loadMaya();
});

after(async () => {
  await demo?.stop();
  maya?.cleanUp();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

/** One participant's device: an emulated browser with Ohi and Maya's fake Ison. */
async function device() {
  const { browser, tab, engine } = await openTab(maya, {
    hubUrl: demo.hubUrl,
    cutting: PRESETS.conversation.cutting,
    owner: "person-demo",
  });
  const ohi = await createOhiWith(engine, {
    hubUrl: demo.hubUrl,
    transport: "ws",
    ticket: () => demo.binding.ticket(),
    // The host's server: one dictation per participant of the call.
    dictationFor: (target) => {
      const asked = target?.target ?? target;
      const note = `${asked.call.meeting}-${asked.participant}`;
      return demo.binding.dictationFor({ note, profile: "conversation" });
    },
    person: { id: "person-demo" },
    preset: "conversation",
    startCapture: fakeIson(maya, tab),
  });
  return { browser, ohi };
}

/** What a tap's dictation shows: its statuses, phrases and readiness. */
function watch(call) {
  const seen = { status: [], phrases: [], readiness: [] };
  call.dictation.onStatus((status) => seen.status.push(status.key));
  call.dictation.onPhrase((phrase) => seen.phrases.push(phrase));
  call.dictation.onReadiness((readiness) => seen.readiness.push(readiness));
  return seen;
}

function talk(seed, ms) {
  const rand = maya.seeded(seed);
  const plan = maya.phrases(rand, ms, { speechMs: [1_800, 3_000], pauseMs: [800, 1_200] });
  return maya.speech(rand, plan).samples;
}

const heard = (seen) => {
  const last = seen.readiness.at(-1);
  return seen.phrases.length >= 1 && last && last.beingHeard === 0 && last.awaited === 0;
};

// covers: REQ-OHI-BROWSER-024
test("a call: each participant's phrases labelled, each stored once", { skip }, async () => {
  const alice = await device();
  const bob = await device();
  try {
    const aliceTrack = new CallTrack(talk(21, 24_000));
    const bobTrack = new CallTrack(talk(22, 24_000));
    const carolTrack = new CallTrack(talk(23, 12_000));
    const a = await alice.ohi.openCall(CALL, {
      participant: "alice",
      track: aliceTrack,
      muteCheckMs: 50,
    });
    const b = await bob.ohi.openCall(CALL, { participant: "bob", track: bobTrack });
    const seenA = watch(a);
    const seenB = watch(b);

    // Both sides tapping one voice: Alice's device captures her; Bob's may not capture her too.
    const echo = new CallTrack(aliceTrack.samples);
    await assert.rejects(
      bob.ohi.openCall(CALL, { participant: "alice", track: echo, source: "remote" }),
      { code: "speakerElsewhere" },
    );
    // Carol has no Ohi: Bob's device taps her remote track beside its own microphone.
    const c = await bob.ohi.openCall(CALL, {
      participant: "carol",
      track: carolTrack,
      source: "remote",
    });
    const seenC = watch(c);

    // Alice's call client mutes her for a while: the dictation pauses, nothing is captured.
    await sleep(3_000);
    aliceTrack.enabled = false;
    await until(() => a.state() === "muted", 5_000, "Alice's tap to be muted");
    await sleep(1_500);
    const unmutedAt = Date.now();
    aliceTrack.enabled = true;
    await until(() => a.state() === "capturing", 5_000, "Alice's tap to capture again");
    // Bob leaves the call: his track ends, and so does his tap.
    await sleep(1_000);
    bobTrack.end();
    assert.deepEqual(await b.ended, { why: "trackEnded" });
    // Carol's sound runs out: Ison ends, the tap with it.
    assert.deepEqual(await c.ended, { why: "ended" });
    await sleep(3_000);
    assert.deepEqual(await a.stop(), { why: "stopped" });

    const taps = [
      [a, seenA, "alice"],
      [b, seenB, "bob"],
      [c, seenC, "carol"],
    ];
    for (const [call, seen, who] of taps) {
      await call.dictation.synced();
      await until(() => heard(seen), 30_000, `every part of ${who} to be heard`);
      assert.equal(seen.readiness.at(-1).missing, 0, who);
      const labels = seen.phrases.map((p) => p.label ?? null);
      assert.ok(
        labels.every((label) => label === who),
        `${who}: ${labels.join(",")}`,
      );
    }
    assert.ok(seenA.status.includes("paused"), `Alice: ${seenA.status.join(",")}`);
    // A label lasts one capture: Alice's phrases before the mute and after it both carry hers.
    assert.ok(seenA.phrases.some((p) => p.saidAtMs < unmutedAt), "a phrase before the mute");
    assert.ok(seenA.phrases.some((p) => p.saidAtMs >= unmutedAt), "a phrase after the mute");
    const ids = new Set(taps.map(([call]) => call.dictation.dictationId));
    assert.equal(ids.size, 3, "one dictation per participant");

    // The binding's committer stores each phrase once, under its participant's label.
    for (const [call, seen, who] of taps) {
      const id = call.dictation.dictationId;
      const seqs = seen.phrases.map((p) => p.seq).sort((x, y) => x - y);
      const stored = () =>
        demo.binding.commits.filter((c) => c.dictationId === id && c.event?.kind === "phrase");
      await until(() => stored().length >= seqs.length, 15_000, `${who}'s phrases stored`);
      assert.deepEqual(
        stored()
          .map((c) => c.seq)
          .sort((x, y) => x - y),
        seqs,
        who,
      );
      for (const commit of stored()) assert.equal(commit.view.label, who, `${who} #${commit.seq}`);
    }
  } finally {
    await alice.ohi.close().catch(() => {});
    await bob.ohi.close().catch(() => {});
    alice.browser.close();
    bob.browser.close();
  }
});
