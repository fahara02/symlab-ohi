// The Night Exchange: the simulated hub (exchange.js) drives the board, the host's desk and the
// conformance lamps. Nothing here hears a sound or calls a network.

import { Board } from "./board.js";
import { Exchange } from "./exchange.js";
import { CHECKS, CORD_NOTES, CORDS, checkPasses } from "./script.js";
import { sound } from "./sound.js";

const $ = (id) => document.getElementById(id);
const speed = Math.min(8, Math.max(0.25, Number(new URLSearchParams(location.search).get("speed"))
  || 1));
const boardElement = $("board");
const exchange = new Exchange();
let lastNow = performance.now();
let autoRing = null;
let wordTimers = [];

// ------------------------------------------------------------------------------- drawing

function element(tag, className, text) {
  const made = document.createElement(tag);
  if (className) made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
}

function saidNodes(said, into) {
  for (const segment of said) {
    if (segment.term || segment.missed) {
      const span = element("span", segment.term ? "term" : "missed", segment.text);
      if (segment.missed) span.title = "Heard without the vocabulary hook";
      into.append(span);
    } else {
      into.append(document.createTextNode(segment.text));
    }
  }
}

function setNixie(id, count) {
  const nixie = $(id);
  nixie.textContent = String(count).padStart(2, "0");
  nixie.classList.toggle("is-zero", count === 0);
}

function lamp(selector, state) {
  const found = boardElement.querySelector(selector);
  if (!found) return;
  found.classList.remove("is-pass", "is-ok", "is-bad", "is-wait");
  if (state) found.classList.add(`is-${state}`);
}

function flash(place) {
  const found = boardElement.querySelector(`.route [data-at="${place}"] .lamp`);
  if (!found) return;
  found.classList.add("is-pass");
  setTimeout(() => found.classList.remove("is-pass"), 380 / speed);
}

function tape(tone, text) {
  const list = $("tape");
  const line = element("li", "", text);
  line.dataset.tone = tone;
  list.append(line);
  while (list.children.length > 12) list.firstChild.remove();
}

function voice(text, tone) {
  const said = $("said");
  said.textContent = text;
  said.style.color = tone === "bad" ? "#ff8b7e" : "";
}

function speaking(event) {
  for (const timer of wordTimers) clearTimeout(timer);
  wordTimers = [];
  const box = $("voice");
  box.classList.add("is-speaking");
  const speaker = $("speaker");
  speaker.textContent = `S${event.speaker}`;
  speaker.dataset.speaker = String(event.speaker);
  const said = $("said");
  said.textContent = "";
  said.style.color = "";
  const words = [];
  for (const segment of event.said) {
    for (const piece of segment.text.split(/(?<=\s)/)) words.push({ ...segment, text: piece });
  }
  const pace = (exchange.timing.said * 0.9) / words.length / speed;
  words.forEach((word, index) => {
    wordTimers.push(setTimeout(() => saidNodes([word], said), index * pace));
  });
  wordTimers.push(setTimeout(() => box.classList.remove("is-speaking"),
    exchange.timing.said / speed));
}

function ledgerRow(event, again) {
  const row = element("li");
  row.append(element("span", "seq", String(event.seq).padStart(4, "0")));
  if (event.kind === "phrase") {
    const who = element("span", "who", `S${event.speaker}`);
    who.dataset.speaker = String(event.speaker);
    row.append(who);
    const text = element("span", again ? "again" : "");
    if (again) text.textContent = `given again, skipped: part ${event.part} is stored`;
    else saidNodes(event.said, text);
    row.append(text);
  } else {
    row.append(element("span", "who", "·"), element("span", "again", `${event.kind}`));
  }
  return row;
}

function addTo(listId, item) {
  const list = $(listId);
  list.querySelector(".empty")?.remove();
  list.append(item);
  list.scrollTop = list.scrollHeight;
}

function archiveCard(kept) {
  const card = element("li");
  card.append(element("b", "", `${exchange.dictationId}/part-${kept.part}.wav`));
  card.append(document.createElement("br"));
  card.append(`sha256 ${kept.sha256.slice(0, 16)}… · receipt: accepted`);
  return card;
}

// ------------------------------------------------------------------------------ the kit

const checkItems = CHECKS.map((check) => {
  const item = element("li");
  item.title = check.text;
  item.append(element("i", "lamp"), check.id);
  $("checks").append(item);
  return { check, item };
});

function showChecks() {
  let passing = 0;
  for (const { check, item } of checkItems) {
    const pass = checkPasses(check, exchange.wired);
    if (pass) passing += 1;
    item.classList.toggle("is-pass", pass);
    item.querySelector(".lamp").classList.toggle("is-ok", pass);
  }
  $("kit-count").textContent = `${passing} of ${CHECKS.length}`;
  $("kit").classList.toggle("is-complete", passing === CHECKS.length);
}

// ------------------------------------------------------------------------- the cords

const tabs = [...document.querySelectorAll(".tabs [role=tab]")];

function selectTab(hook) {
  for (const tab of tabs) {
    const chosen = tab.dataset.hook === hook;
    tab.setAttribute("aria-selected", String(chosen));
    tab.tabIndex = chosen ? 0 : -1;
    document.getElementById(`code-${tab.dataset.hook}`).hidden = !chosen;
  }
  for (const item of document.querySelectorAll("#contract li")) {
    item.classList.toggle("is-chosen", item.dataset.hook === hook);
  }
}

for (const tab of tabs) tab.addEventListener("click", () => selectTab(tab.dataset.hook));

function allWired() {
  return CORDS.every((cord) => exchange.wired[cord]);
}

function toggle(cord, on) {
  exchange.wire(cord, on);
  board.set(cord, on);
  if (on) sound.plug();
  else sound.unplug();
  if (on) selectTab(cord);
  showJack(cord);
  for (const tab of tabs) tab.classList.toggle("is-wired", exchange.wired[tab.dataset.hook]);
  for (const item of document.querySelectorAll("#contract li")) {
    item.classList.toggle("is-wired", exchange.wired[item.dataset.hook]);
  }
  showChecks();
  boardElement.classList.toggle("is-through", exchange.through && allWired());
  $("all").textContent = allWired() ? "Pull out all five" : "Plug in all five";
  $("crash").disabled = !exchange.wired.commit;
}

function showJack(cord) {
  const selector = `.jack[data-cord="${cord}"] .lamp`;
  if (exchange.wired[cord]) lamp(selector, "ok");
  else if (exchange.waiting === cord) lamp(selector, "bad");
  else if (cord === "commit" && exchange.journal.length > 0) lamp(selector, "wait");
  else if (cord === "archive" && exchange.spool.length > 0) lamp(selector, "wait");
  else lamp(selector, null);
}

const board = new Board(boardElement, {
  onToggle: toggle,
  onWrongJack: (jack, cord) => {
    board.refuse(jack);
    tape("note", `That socket takes the ${jack} cord, not ${cord}.`);
  },
});

// ------------------------------------------------------------------------ the exchange

function celebrate() {
  boardElement.classList.add("is-through");
  sound.bell();
  boardElement.querySelectorAll(".route .lamp").forEach((found, index) => {
    setTimeout(() => {
      found.classList.add("is-ok");
      setTimeout(() => found.classList.remove("is-ok"), 1400);
    }, index * 90);
  });
  tape("ok", "Five cords. The line is through: every word stored once, every part kept.");
}

exchange.on((event) => {
  switch (event.type) {
    case "tape":
      tape(event.tone, event.text);
      break;
    case "reset":
      for (const id of ["ledger", "archive"]) $(id).replaceChildren();
      $("ledger").append(element("li", "empty", "Nothing stored yet."));
      $("archive").append(element("li", "empty", "The drawer is empty."));
      setNixie("journal", 0);
      setNixie("spool", 0);
      $("dictation").textContent = exchange.dictationId;
      break;
    case "phase":
      boardElement.dataset.phase = event.phase;
      if (event.phase === "ringing") voice("Ringing: the page asks the hub for a dictation.");
      break;
    case "route":
      for (const place of event.at) flash(place);
      sound.relay();
      break;
    case "blocked":
      showJack(event.cord);
      voice(`The hub is waiting on ${event.cord}. ${CORD_NOTES[event.cord].missing}`, "bad");
      sound.refuse();
      break;
    case "wired":
      showJack(event.cord);
      break;
    case "speaking":
      speaking(event);
      break;
    case "committed":
      setNixie("journal", event.journal);
      setNixie("spool", event.spool);
      showJack("commit");
      showJack("archive");
      break;
    case "stored":
      for (const stored of event.events) addTo("ledger", ledgerRow(stored, false));
      sound.print(Math.min(10, 4 + event.events.length * 2));
      break;
    case "skipped":
      for (const again of event.events) {
        if (again.kind === "phrase") addTo("ledger", ledgerRow(again, true));
      }
      break;
    case "acked":
      setNixie("journal", 0);
      showJack("commit");
      break;
    case "kept":
      setNixie("spool", event.spool);
      addTo("archive", archiveCard(event.part));
      showJack("archive");
      break;
    case "crash":
      boardElement.classList.add("is-crashed");
      $("crash").disabled = true;
      break;
    case "restart":
      boardElement.classList.remove("is-crashed");
      $("crash").disabled = !exchange.wired.commit;
      break;
    case "through":
      celebrate();
      break;
    case "done":
      voice(`All said, all kept: ${event.phrases} phrases, ${event.parts} parts.`);
      clearTimeout(autoRing);
      autoRing = setTimeout(() => exchange.ring(), 9000 / speed);
      break;
    default:
  }
});

// ---------------------------------------------------------------------------- the keys

$("ring").addEventListener("click", () => {
  clearTimeout(autoRing);
  exchange.ring();
  for (const cord of CORDS) showJack(cord);
});
$("crash").addEventListener("click", () => {
  if (exchange.crash()) $("crash").disabled = true;
});
$("all").addEventListener("click", () => {
  const on = !allWired();
  CORDS.forEach((cord, index) => {
    setTimeout(() => {
      if (exchange.wired[cord] !== on) toggle(cord, on);
    }, index * 160);
  });
});
$("sound").addEventListener("click", () => {
  sound.enabled = !sound.enabled;
  $("sound").setAttribute("aria-pressed", String(sound.enabled));
  $("sound").textContent = sound.enabled ? "Sound on" : "Sound off";
});

// ----------------------------------------------------------------------------- start

const wave = $("wave");
for (let bar = 0; bar < 22; bar += 1) {
  const line = element("i");
  line.style.setProperty("--n", String(bar));
  line.style.setProperty("--h", String(0.25 + Math.abs(Math.sin(bar * 1.7)) * 0.75));
  wave.append(line);
}
for (const cord of CORDS) board.set(cord, false, { animate: false });
selectTab("identify");
showChecks();
document.fonts?.ready.then(() => board.layout());

function frame(now) {
  const elapsed = Math.min(100, now - lastNow);
  lastNow = now;
  exchange.advance(elapsed * speed);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
setTimeout(() => exchange.ring(), 600 / speed);

globalThis.ohiExchange = exchange;
