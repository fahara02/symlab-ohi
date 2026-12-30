// The exchange's sounds, made with the Web Audio API: no files. The context starts on the first
// gesture, as browsers require, and every sound is quiet and short.

let context = null;
let enabled = true;
let noise = null;
let unlocked = false;

// No context before the visitor's first gesture: browsers refuse one, and say so.
for (const kind of ["pointerdown", "keydown"]) {
  globalThis.addEventListener?.(kind, () => {
    unlocked = true;
  }, { once: true, capture: true });
}

function audio() {
  if (!enabled || !unlocked) return null;
  if (!context) {
    const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!Context) return null;
    context = new Context();
  }
  if (context.state === "suspended") context.resume();
  return context;
}

function noiseBuffer(ctx) {
  if (noise) return noise;
  noise = ctx.createBuffer(1, ctx.sampleRate * 0.25, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let at = 0; at < data.length; at += 1) data[at] = Math.random() * 2 - 1;
  return noise;
}

/** A burst of filtered noise: a click, a clack. */
function burst(ctx, when, { frequency, q = 1, gain, length }) {
  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = frequency;
  filter.Q.value = q;
  const level = ctx.createGain();
  level.gain.setValueAtTime(gain, when);
  level.gain.exponentialRampToValueAtTime(0.0001, when + length);
  source.connect(filter).connect(level).connect(ctx.destination);
  source.start(when);
  source.stop(when + length + 0.02);
}

/** A tone that rings down. */
function tone(ctx, when, { frequency, type = "sine", gain, length, attack = 0.004 }) {
  const oscillator = ctx.createOscillator();
  oscillator.type = type;
  oscillator.frequency.value = frequency;
  const level = ctx.createGain();
  level.gain.setValueAtTime(0.0001, when);
  level.gain.exponentialRampToValueAtTime(gain, when + attack);
  level.gain.exponentialRampToValueAtTime(0.0001, when + length);
  oscillator.connect(level).connect(ctx.destination);
  oscillator.start(when);
  oscillator.stop(when + length + 0.02);
}

const play = (make) => {
  const ctx = audio();
  if (ctx) make(ctx, ctx.currentTime + 0.01);
};

export const sound = {
  get enabled() {
    return enabled;
  },
  set enabled(on) {
    enabled = on;
    if (!on && context) context.suspend();
  },
  /** A plug seated in its jack: a brass clack and a thump. */
  plug: () => play((ctx, now) => {
    burst(ctx, now, { frequency: 2400, q: 2, gain: 0.5, length: 0.05 });
    tone(ctx, now, { frequency: 110, gain: 0.35, length: 0.12 });
  }),
  /** A plug pulled out: a lighter, higher click. */
  unplug: () => play((ctx, now) => {
    burst(ctx, now, { frequency: 3600, q: 3, gain: 0.3, length: 0.04 });
  }),
  /** A relay as a lamp lights. */
  relay: () => play((ctx, now) => {
    burst(ctx, now, { frequency: 5200, q: 6, gain: 0.07, length: 0.015 });
  }),
  /** The hub says no: a low, short buzz. */
  refuse: () => play((ctx, now) => {
    tone(ctx, now, { frequency: 147, type: "square", gain: 0.05, length: 0.22 });
    tone(ctx, now + 0.24, { frequency: 131, type: "square", gain: 0.05, length: 0.26 });
  }),
  /** A line stored: the teleprinter's clatter. */
  print: (keys = 6) => play((ctx, now) => {
    for (let key = 0; key < keys; key += 1) {
      const at = now + key * 0.045 + Math.random() * 0.012;
      burst(ctx, at, { frequency: 1500 + Math.random() * 900, q: 4, gain: 0.12, length: 0.03 });
    }
  }),
  /** The line goes through: the exchange's bell, three notes. */
  bell: () => play((ctx, now) => {
    [659.25, 830.61, 987.77, 1318.5].forEach((frequency, index) => {
      tone(ctx, now + index * 0.11, { frequency, gain: 0.16, length: 1.8 });
      tone(ctx, now + index * 0.11, { frequency: frequency * 2.01, gain: 0.03, length: 0.9 });
    });
  }),
};
