// The switchboard's cords and plugs. Each plug stands in its rest on the shelf, or hangs from its
// jack; a cord runs from the plug's boot down into the shelf. A plug is dragged to its jack, or a
// tap on a jack or a plug puts it in or takes it out. The jacks are the buttons; the plugs and
// the cords are drawing.

import { CORDS } from "./script.js";

const SVG = "http://www.w3.org/2000/svg";
const PLUG_HEIGHT = 74;
const SNAP = 48;

const plugDrawing = (cord) => `<svg viewBox="0 0 26 74" aria-hidden="true">
  <defs><linearGradient id="brass-${cord}" x1="0" x2="1">
    <stop offset="0" stop-color="#6f511c"/><stop offset="0.35" stop-color="#f3d98f"/>
    <stop offset="0.6" stop-color="#c9a24a"/><stop offset="1" stop-color="#6f511c"/>
  </linearGradient></defs>
  <circle cx="13" cy="4" r="3.6" fill="url(#brass-${cord})"/>
  <rect x="10.5" y="6" width="5" height="5" fill="#1a1410"/>
  <rect x="9" y="10" width="8" height="12" rx="1" fill="url(#brass-${cord})"/>
  <rect x="8" y="22" width="10" height="3" fill="#1a1410"/>
  <rect x="6" y="25" width="14" height="14" rx="2" fill="url(#brass-${cord})"/>
  <path d="M5 39 h16 l-2 31 q-6 5 -12 0 z" fill="var(--${cord})"/>
  <path d="M7 44 h12 M7.5 50 h11 M8 56 h10 M8.5 62 h9" stroke="#00000044" stroke-width="2"/>
  <path d="M9 41 v26" stroke="#ffffff33" stroke-width="2"/>
</svg>`;

const ease = (t) => 1 - (1 - t) ** 3;
const SWING_MS = 1400;
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export class Board {
  /** `onToggle(cord, on)` is told each time the visitor plugs a cord in or pulls it out. */
  constructor(root, { onToggle, onWrongJack }) {
    this.root = root;
    this.onToggle = onToggle;
    this.onWrongJack = onWrongJack;
    this.svg = document.createElementNS(SVG, "svg");
    this.svg.classList.add("cords");
    this.svg.setAttribute("aria-hidden", "true");
    root.append(this.svg);
    this.cords = {};
    for (const cord of CORDS) this.cords[cord] = this.makeCord(cord);
    this.frame = null;
    this.layout();
    new ResizeObserver(() => this.layout()).observe(root);
    for (const jack of root.querySelectorAll(".jack")) {
      jack.addEventListener("click", () => {
        const cord = jack.dataset.cord;
        this.onToggle(cord, !this.cords[cord].wired);
      });
    }
  }

  makeCord(cord) {
    const group = document.createElementNS(SVG, "g");
    const paths = ["cord-shade", "cord-cloth", "cord-weave", "cord-spark"].map((name) => {
      const path = document.createElementNS(SVG, "path");
      path.classList.add(name);
      if (name === "cord-cloth") path.setAttribute("stroke", `var(--${cord})`);
      group.append(path);
      return path;
    });
    this.svg.append(group);
    const plug = document.createElement("div");
    plug.className = "plug";
    plug.dataset.cord = cord;
    plug.innerHTML = plugDrawing(cord);
    this.root.append(plug);
    const side = CORDS.indexOf(cord) % 2 === 0 ? -1 : 1;
    const state = { cord, plug, paths, side, wired: false, at: { x: 0, y: 0 }, from: null,
      to: null, swing: null };
    this.listenDrag(state);
    return state;
  }

  /** Where a jack's hole and a rest are, in the board's coordinates. */
  places(cord) {
    const box = this.root.getBoundingClientRect();
    const centre = (element) => {
      const rect = element.getBoundingClientRect();
      return { x: rect.left - box.left + rect.width / 2, y: rect.top - box.top + rect.height / 2 };
    };
    const hole = centre(this.root.querySelector(`.jack[data-cord="${cord}"] .hole`));
    const rest = centre(this.root.querySelector(`.rest[data-cord="${cord}"]`));
    return {
      jack: { x: hole.x, y: hole.y - 2 },
      rest: { x: rest.x, y: rest.y - PLUG_HEIGHT + 4 },
      hole: rest,
    };
  }

  layout() {
    for (const state of Object.values(this.cords)) {
      if (state.dragging || state.to) continue;
      const places = this.places(state.cord);
      state.at = state.wired ? places.jack : places.rest;
      this.draw(state);
    }
  }

  /** Draws a plug at its tip and its cord, from the boot into the shelf's hole. */
  draw(state) {
    const { x, y } = state.at;
    state.plug.style.transform = `translate(${x - 13}px, ${y}px)`;
    const hole = this.places(state.cord).hole;
    const boot = { x, y: y + PLUG_HEIGHT - 4 };
    const drop = Math.max(0, hole.y - boot.y);
    const spread = Math.abs(hole.x - boot.x);
    const sag = Math.max(26, drop * 0.75 + spread * 0.18);
    const rise = hole.y - Math.max(18, drop * 0.3);
    const bulge = state.side * Math.min(22, 8 + drop * 0.12) + this.swing(state);
    const d = drop < 6 && spread < 4 ? ""
      : `M${boot.x} ${boot.y} C${boot.x + bulge} ${boot.y + sag} ${hole.x + bulge * 0.7} ${rise}`
        + ` ${hole.x} ${hole.y + 6}`;
    for (const path of state.paths) path.setAttribute("d", d);
  }

  /** How far a cord still swings sideways after its plug moved, in pixels. */
  swing(state) {
    if (!state.swing) return 0;
    const age = performance.now() - state.swing;
    if (age > SWING_MS) {
      state.swing = null;
      return 0;
    }
    return 16 * Math.exp(-age / 380) * Math.sin(age / 85);
  }

  /** Moves a plug to its jack or its rest, drawing the cord as it goes. */
  set(cord, on, { animate = true } = {}) {
    const state = this.cords[cord];
    state.wired = on;
    const jack = this.root.querySelector(`.jack[data-cord="${cord}"]`);
    jack.setAttribute("aria-pressed", String(on));
    const label = on ? "plugged in; press to pull out" : "press to plug in";
    jack.setAttribute("aria-label", `${cord}: ${label}`);
    if (!animate || calm()) {
      state.to = null;
      state.at = this.places(cord)[on ? "jack" : "rest"];
      this.draw(state);
      return;
    }
    state.from = { ...state.at, t: performance.now() };
    state.to = on ? "jack" : "rest"; // measured again each frame: the page may move meanwhile
    this.animate();
  }

  animate() {
    if (this.frame) return;
    const step = (now) => {
      let moving = false;
      for (const state of Object.values(this.cords)) {
        if (!state.to) {
          if (state.swing) {
            this.draw(state);
            moving = true;
          }
          continue;
        }
        const t = Math.min(1, Math.max(0, (now - state.from.t) / 420));
        const k = ease(t);
        const lift = Math.sin(Math.PI * t) * 30;
        const target = this.places(state.cord)[state.to];
        state.at = {
          x: state.from.x + (target.x - state.from.x) * k,
          y: state.from.y + (target.y - state.from.y) * k - lift,
        };
        this.draw(state);
        moving = true;
        if (t >= 1) {
          state.to = null;
          state.swing = now;
        }
      }
      this.frame = moving ? requestAnimationFrame(step) : null;
    };
    this.frame = requestAnimationFrame(step);
  }

  listenDrag(state) {
    const { plug } = state;
    let start = null;
    plug.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      plug.setPointerCapture(event.pointerId);
      state.to = null;
      start = { x: event.clientX, y: event.clientY, at: { ...state.at }, moved: false };
      plug.classList.add("is-dragging");
      state.dragging = true;
    });
    plug.addEventListener("pointermove", (event) => {
      if (!start) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (Math.hypot(dx, dy) > 6) start.moved = true;
      state.at = { x: start.at.x + dx, y: start.at.y + dy };
      this.draw(state);
      this.markTarget(this.nearestJack(state.at));
    });
    const end = () => {
      if (!start) return;
      const { moved } = start;
      start = null;
      state.dragging = false;
      plug.classList.remove("is-dragging");
      this.markTarget(null);
      if (!moved) {
        this.onToggle(state.cord, !state.wired);
        return;
      }
      const near = this.nearestJack(state.at);
      if (near && near !== state.cord) this.onWrongJack(near, state.cord);
      const on = near === state.cord;
      if (on !== state.wired) this.onToggle(state.cord, on);
      else this.set(state.cord, state.wired);
      if (!calm()) state.swing = performance.now();
    };
    plug.addEventListener("pointerup", end);
    plug.addEventListener("pointercancel", end);
  }

  /** The cord of the jack whose hole is within reach of a plug's tip, or null. */
  nearestJack(at) {
    let best = null;
    let distance = SNAP;
    for (const cord of CORDS) {
      const { jack } = this.places(cord);
      const away = Math.hypot(jack.x - at.x, jack.y - at.y);
      if (away < distance) {
        distance = away;
        best = cord;
      }
    }
    return best;
  }

  markTarget(cord) {
    for (const jack of this.root.querySelectorAll(".jack")) {
      jack.classList.toggle("is-target", jack.dataset.cord === cord);
    }
  }

  /** Shakes a jack that was offered the wrong cord. */
  refuse(cord) {
    const jack = this.root.querySelector(`.jack[data-cord="${cord}"]`);
    jack.classList.remove("is-wrong");
    void jack.offsetWidth;
    jack.classList.add("is-wrong");
  }
}
