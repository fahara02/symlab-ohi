// The demo page: ohi-browser over the demo's hub and binding. Everything it shows comes from
// Ohi's plain messages and events; the microphone is Ison's, handed to the shared worker.

import { createOhi, describeError } from "@fhr-den/ohi-browser";
import { startCapture } from "@fhr-den/symlab-ison";

const HUB = `http://${location.hostname}:7700`;
const $ = (id) => document.getElementById(id);

async function post(address, body) {
  const response = await fetch(address, { method: "POST", body: JSON.stringify(body ?? {}) });
  if (!response.ok) throw new Error(`${address} answered ${response.status}`);
  return response.json();
}

let ohi = null;
let dictation = null;
let capture = null;
let track = null;

function show(status) {
  $("status").textContent = status.text;
  $("status").className = status.tone;
  $("notices").replaceChildren(
    ...status.notices.map((notice) => {
      const item = document.createElement("li");
      item.textContent = notice.text;
      item.className = notice.tone;
      return item;
    }),
  );
  const kind = status.state.kind;
  $("start").disabled = !["editing", "paused", "speakerGone"].includes(kind);
  $("stop").disabled = kind !== "speaking";
  $("take").disabled = !["speakerElsewhere", "micElsewhere", "replaced", "speakerGone"].includes(
    kind,
  );
}

function addPhrase(phrase) {
  const item = document.createElement("li");
  item.textContent = phrase.text;
  const marks = [phrase.segment ? `after ${phrase.segment.after}` : "", phrase.label ?? ""];
  const small = document.createElement("small");
  small.textContent = marks.filter(Boolean).length ? ` (${marks.filter(Boolean).join(", ")})` : "";
  item.append(small);
  $("phrases").append(item);
  $("live").textContent = "";
}

async function open() {
  if (dictation) await dictation.leave();
  if (ohi) await ohi.close();
  ohi = await createOhi({
    hubUrl: HUB,
    ticket: () => post("/app/ticket"),
    dictationFor: async (target) => (await post("/app/dictation", { target })).dictationId,
    person: { id: "person-demo" },
    preset: $("preset").value,
    hub: "1.1", // "1.0" turns off what an older hub refuses: handOver, segmentMarks, reportLost
    nadi: { traceparent: true },
  });
  const profile = ohi.preset.profile;
  dictation = await ohi.open({ note: $("note").value, profile });
  $("phrases").replaceChildren();
  dictation.onStatus(show);
  dictation.onLiveWords((live) => ($("live").textContent = live.text));
  dictation.onPhrase(addPhrase);
  dictation.onCaptureHint((hint) => console.info("hint", hint.kind));
  dictation.onSegment((segment) => console.info("segment", segment));
  show(dictation.describe());
}

/** Speaks here, or takes the speaker over ("Use it here"). */
async function speak(takeOver) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  [track] = stream.getAudioTracks();
  const { port1, port2 } = new MessageChannel();
  const stop = () => capture?.stop().catch(() => {});
  try {
    if (takeOver) await dictation.takeOver(port2, { stop });
    else await dictation.speak(port2, { stop });
    capture = await startCapture(track, { sink: port1 });
  } catch (error) {
    track.stop();
    const said = describeError(error);
    $("status").textContent = said.text;
    $("status").className = said.tone;
  }
}

async function stopSpeaking() {
  await dictation.stopSpeaking();
  await capture?.stop().catch(() => {});
  track?.stop();
  capture = null;
}

async function refreshStored() {
  if (!dictation) return;
  const address = `/app/commits?dictationId=${encodeURIComponent(dictation.dictationId)}`;
  const { commits } = await (await fetch(address)).json();
  $("stored").textContent = `${commits.length} events`;
}

$("open").onclick = () => open().catch((error) => ($("status").textContent = error.message));
$("start").onclick = () => speak(false);
$("take").onclick = () => speak(true);
$("stop").onclick = () => stopSpeaking();
setInterval(() => refreshStored().catch(() => {}), 2000);
