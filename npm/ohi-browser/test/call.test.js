import { test } from "node:test";
import assert from "node:assert/strict";
import { createOhiWith } from "../src/ohi.js";
import { baseOptions, fakeEngine } from "./fake-engine.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A call client's audio track: `enabled` turned off to mute, `end()` when the person leaves. */
class FakeTrack extends EventTarget {
  constructor(kind = "audio") {
    super();
    this.kind = kind;
    this.enabled = true;
    this.readyState = "live";
  }

  end() {
    this.readyState = "ended";
    this.dispatchEvent(new Event("ended"));
  }
}

/** Ison's startCapture as a fake: each session ends on stop() or when its track ends. */
function fakeIson() {
  const sessions = [];
  const startCapture = async (track, settings) => {
    let settle;
    const done = new Promise((resolve) => {
      settle = resolve;
    });
    const session = { track, settings, stopped: 0, contextRate: 16_000, done };
    session.stop = async () => {
      session.stopped += 1;
      settle();
      return done;
    };
    track.addEventListener("ended", () => settle());
    sessions.push(session);
    return session;
  };
  return { sessions, startCapture };
}

async function setUp(more = {}) {
  const engine = fakeEngine();
  const ison = fakeIson();
  const asked = [];
  const ohi = await createOhiWith(
    engine,
    baseOptions({
      startCapture: ison.startCapture,
      dictationFor: async (target) => {
        asked.push(target);
        return `d-${target.call.meeting}-${target.participant}`;
      },
      ...more,
    }),
  );
  return { engine, ison, ohi, asked };
}

const callsOf = (handle, name) => handle.calls.filter((c) => c[0] === name);

// covers: REQ-OHI-BROWSER-019
test("openCall attaches the participant's dictation and labels every part", async () => {
  const { engine, ison, ohi, asked } = await setUp();
  const track = new FakeTrack();
  const call = await ohi.openCall({ meeting: "m1" }, { participant: "alice", track });
  assert.deepEqual(asked, [{ call: { meeting: "m1" }, participant: "alice" }]);
  const handle = engine.handles[0];
  assert.equal(handle.dictationId, "d-m1-alice");
  assert.equal(handle.role, "speaker");
  assert.deepEqual(
    handle.calls.map((c) => c[0]),
    ["speak", "label"],
  );
  assert.equal(callsOf(handle, "speak")[0][2].source, "mic");
  assert.deepEqual(callsOf(handle, "label")[0], ["label", "alice"]);
  const [session] = ison.sessions;
  assert.equal(session.track, track);
  assert.equal(session.settings.whenTrackEnds, "stop");
  const speakPort = callsOf(handle, "speak")[0][1];
  assert.equal(typeof session.settings.sink.postMessage, "function", "Ison sends to a port");
  assert.notEqual(session.settings.sink, speakPort, "the other end of the channel");
  assert.equal(call.state(), "capturing");
  assert.equal(call.participant, "alice");
  assert.equal(call.dictation.dictationId, "d-m1-alice");
  await ohi.close();
});

// covers: REQ-OHI-BROWSER-020
test("remote mode speaks from the remote source", async () => {
  const { engine, ohi } = await setUp();
  const call = await ohi.openCall(
    { meeting: "m1" },
    { participant: "bob", track: new FakeTrack(), source: "remote" },
  );
  assert.equal(callsOf(engine.handles[0], "speak")[0][2].source, "remote");
  assert.equal(call.source, "remote");
  await call.stop();
});

// covers: REQ-OHI-BROWSER-021
test("stop ends Ison's capture first, then the open part is cut and kept", async () => {
  const { engine, ison, ohi } = await setUp();
  const track = new FakeTrack();
  const call = await ohi.openCall({ meeting: "m1" }, { participant: "alice", track });
  const states = [];
  call.onChange((state) => states.push(state));
  assert.deepEqual(await call.stop(), { why: "stopped" });
  assert.equal(ison.sessions[0].stopped >= 1, true);
  assert.equal(callsOf(engine.handles[0], "stopSpeaking").length >= 1, true);
  assert.deepEqual(states, ["stopped"]);
  assert.equal(engine.handles[0].left, false, "stop keeps the dictation attached");
  await call.leave();
  assert.equal(engine.handles[0].left, true);
});

// covers: REQ-OHI-BROWSER-021
test("the track ending ends the tap where Ison ended", async () => {
  const { engine, ohi } = await setUp();
  const track = new FakeTrack();
  const call = await ohi.openCall({ meeting: "m1" }, { participant: "alice", track });
  track.end();
  assert.deepEqual(await call.ended, { why: "trackEnded" });
  assert.equal(call.state(), "stopped");
  assert.equal(callsOf(engine.handles[0], "stopSpeaking").length, 1);
});

// covers: REQ-OHI-BROWSER-022
test("a muted track pauses the dictation; unmuted, a new capture is labelled again", async () => {
  const { engine, ison, ohi } = await setUp();
  const track = new FakeTrack();
  const call = await ohi.openCall(
    { meeting: "m1" },
    { participant: "alice", track, muteCheckMs: 20 },
  );
  const handle = engine.handles[0];
  track.enabled = false;
  await sleep(80);
  assert.equal(call.state(), "muted");
  assert.equal(callsOf(handle, "pause").length, 1);
  assert.equal(ison.sessions[0].stopped >= 1, true, "nothing captures while muted");
  track.enabled = true;
  await sleep(80);
  assert.equal(call.state(), "capturing");
  assert.equal(ison.sessions.length, 2);
  assert.deepEqual(
    callsOf(handle, "label").map((c) => c[1]),
    ["alice", "alice"],
  );
  track.enabled = false;
  await sleep(80);
  track.end();
  assert.deepEqual(await call.ended, { why: "trackEnded" });
});

// covers: REQ-OHI-BROWSER-021
test("the worker taking the capture away ends the tap with its reason", async () => {
  const { engine, ohi } = await setUp();
  const track = new FakeTrack();
  const call = await ohi.openCall({ meeting: "m1" }, { participant: "alice", track });
  engine.handles[0].workerStops("replaced");
  assert.deepEqual(await call.ended, { why: "replaced" });
});

// covers: REQ-OHI-BROWSER-023
test("a refused speak leaves the dictation and throws", async () => {
  const { engine, ison, ohi } = await setUp();
  engine.refuse = "speakerElsewhere";
  await assert.rejects(
    ohi.openCall({ meeting: "m1" }, { participant: "alice", track: new FakeTrack() }),
    { code: "speakerElsewhere" },
  );
  assert.equal(engine.handles[0].left, true);
  assert.equal(ison.sessions.length, 0);
});

// covers: REQ-OHI-BROWSER-023
test("bad call options are refused by name before anything opens", async () => {
  const { engine, ison, ohi, asked } = await setUp();
  const track = new FakeTrack();
  const ended = Object.assign(new FakeTrack(), { readyState: "ended" });
  const cases = [
    [undefined, /participant, track/],
    [{ track }, /participant/],
    [{ participant: "a b", track }, /participant/],
    [{ participant: "x".repeat(33), track }, /participant/],
    [{ participant: "alice" }, /track/],
    [{ participant: "alice", track: new FakeTrack("video") }, /audio track/],
    [{ participant: "alice", track: ended }, /ended/],
    [{ participant: "alice", track, source: "screen" }, /source/],
    [{ participant: "alice", track, role: "viewer" }, /role/],
    [{ participant: "alice", track, capture: { sink: {} } }, /capture/],
    [{ participant: "alice", track, muteCheckMs: 5 }, /muteCheckMs/],
    [{ participant: "alice", track, label: "x" }, /no option named label/],
  ];
  for (const [options, message] of cases) {
    await assert.rejects(ohi.openCall({ meeting: "m1" }, options), message);
  }
  assert.deepEqual(asked, []);
  assert.equal(engine.handles.length, 0);
  assert.equal(ison.sessions.length, 0);
  await assert.rejects(
    createOhiWith(fakeEngine(), baseOptions({ startCapture: "ison" })),
    /startCapture/,
  );
});
