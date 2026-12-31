// A stand-in for shruti-browser's module: it records the options Ohi gives it, and its handles
// let a test play states, hub messages, levels and capture marks.

export class FakeHandle {
  constructor(dictationId, role) {
    this.dictationId = dictationId;
    this.role = role;
    this.current = { kind: "connecting", attempt: 0 };
    this.listeners = {
      state: new Set(),
      message: new Set(),
      level: new Set(),
      mark: new Set(),
      stop: new Set(),
    };
    this.calls = [];
    this.left = false;
  }

  on(kind, listener) {
    this.listeners[kind].add(listener);
    return () => this.listeners[kind].delete(listener);
  }

  play(kind, ...values) {
    for (const listener of this.listeners[kind]) listener(...values);
  }

  /** Plays a new state. */
  state(next) {
    if (next === undefined) return this.current;
    this.current = next;
    this.play("state", next);
    return next;
  }

  message(message) {
    this.play("message", message);
  }

  onState(l) {
    return this.on("state", l);
  }
  onMessage(l) {
    return this.on("message", l);
  }
  onLevel(l) {
    return this.on("level", l);
  }
  onCaptureMark(l) {
    return this.on("mark", l);
  }
  onCaptureStopped(l) {
    return this.on("stop", l);
  }
  async speak(sink, options) {
    this.calls.push(["speak", sink, options]);
    if (this.refuse) throw Object.assign(new Error("refused"), { code: this.refuse });
    this.stopCapture = options?.stop ?? null;
  }
  /** The worker stops taking the capture's sound: its stop first, then the listeners. */
  workerStops(why) {
    const stop = this.stopCapture;
    this.stopCapture = null;
    stop?.();
    this.play("stop", why);
  }
  async label(label) {
    this.calls.push(["label", label]);
  }
  async pause() {
    this.calls.push(["pause"]);
    this.workerStops("paused");
  }
  async stopSpeaking() {
    this.calls.push(["stopSpeaking"]);
    if (this.stopCapture) this.workerStops("stopped");
  }
  async leave() {
    this.left = true;
  }
}

/** A fake engine; `engine.opened` holds the options of each openShrutiBrowser call. */
export function fakeEngine() {
  const engine = {
    opened: [],
    handles: [],
    closed: false,
    async openShrutiBrowser(options) {
      engine.opened.push(options);
      return {
        attach: async (dictationId, role) => {
          const handle = new FakeHandle(dictationId, role);
          handle.refuse = engine.refuse ?? null;
          engine.handles.push(handle);
          return handle;
        },
        dictations: async () => [],
        onDictations: () => () => {},
        kept: async () => [],
        purge: async () => ({}),
        storageState: async () => null,
        rotateKey: async () => ({ rotatedAtMs: 1 }),
        stats: async () => ({ partsSent: 0 }),
        signOut: async (o) => ({ dropped: [], o }),
        close: async () => {
          engine.closed = true;
        },
      };
    },
  };
  return engine;
}

/** Ohi's options with the host's functions filled in. */
export function baseOptions(more = {}) {
  return {
    hubUrl: "https://speech.example.org",
    ticket: async (dictationId) => ({
      token: `ticket-${dictationId ?? "open"}`,
      expiresInMs: 60_000,
    }),
    dictationFor: async (target) => `d-${target.note ?? "x"}`,
    person: { id: "person-1" },
    ...more,
  };
}
