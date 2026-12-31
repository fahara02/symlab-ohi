// createOhi over a given shruti-browser module (`engine`): index.js passes the real one, tests a
// stand-in or an emulated tab's.

import { plan } from "./bridge.js";
import { MESSAGES } from "./messages.js";
import { Notices } from "./notices.js";
import { OhiDictation } from "./dictation.js";
import { OhiCall, checkCall } from "./call.js";

/** Reports from the engine go to Ohi's notices, then to the host's own hook. */
function relay(notices, method, hook) {
  return (value) => {
    notices[method](value);
    try {
      hook?.(value);
    } catch {
      // The host's hook failing changes nothing here.
    }
  };
}

/** `open(target, role)` or `open(target, { role })`. */
function roleOf(options, preset) {
  const role = typeof options === "string" ? options : options?.role;
  return role ?? preset.role;
}

/** Sets Ohi up in this tab with `engine` (shruti-browser's module). See index.d.ts. */
export async function createOhiWith(engine, options) {
  const planned = plan(options);
  const table = { ...MESSAGES, ...options.messages };
  const notices = new Notices(table);
  const targets = new Map();
  const replacementFor =
    options.replacementFor ?? ((old, target) => options.dictationFor({ replaces: old, target }));
  const shruti = await engine.openShrutiBrowser({
    ...planned.browser,
    getToken: (dictationId) => options.ticket(dictationId),
    onGone: async (old) => {
      const target = targets.get(old) ?? null;
      const id = await replacementFor(old, target);
      if (id && target !== null) targets.set(id, target);
      return id ?? undefined;
    },
    onJournal: relay(notices, "journal", options.onJournal),
    onStorage: relay(notices, "storage", options.onStorage),
    onDropped: relay(notices, "dropped", options.onDropped),
  });
  const open = new Set();
  const calls = new Set();
  let ison = null;
  /** Ison's startCapture: the host's, or Ison's own, imported when the first call needs it. */
  const startCapture = async () => {
    if (options.startCapture) return options.startCapture;
    ison ??= import("@fhr-den/symlab-ison");
    return (await ison).startCapture;
  };

  /** Attaches to the target's dictation as `role`; resolves with an OhiDictation. */
  async function attach(target, role) {
    const dictationId = await options.dictationFor(target);
    if (typeof dictationId !== "string" || dictationId === "") {
      throw new TypeError("dictationFor(target) must resolve with a dictation id");
    }
    targets.set(dictationId, target);
    const handle = await shruti.attach(dictationId, role);
    const terms = options.terms;
    const lexicon =
      typeof terms?.lexicon === "function" ? await terms.lexicon(target) : terms?.lexicon;
    const dictation = new OhiDictation(handle, {
      target,
      messages: table,
      notices,
      lexicon,
      termSettings: terms?.settings,
    });
    open.add(dictation);
    const leave = dictation.leave.bind(dictation);
    dictation.leave = async () => {
      open.delete(dictation);
      return leave();
    };
    return dictation;
  }

  return {
    /** The preset in use: `{ name, profile, role, cutting }`. */
    preset: planned.preset,
    /** The hub release the bridge settings are for, and the settings. */
    hub: planned.hub,
    bridge: { ...planned.settings },

    /**
     * Attaches to the target's dictation (your server opens or finds it: `dictationFor`) as
     * `role`, the preset's by default; resolves with an OhiDictation.
     */
    open(target, roleOrOptions) {
      return attach(target, roleOf(roleOrOptions, planned.preset));
    },

    /**
     * Captures one participant's track into their dictation of the call `target` (your server
     * opens or finds it: `dictationFor({ call, participant })`), every part labelled with the
     * participant. Resolves with an OhiCall once Ison captures; a bad option throws first.
     */
    async openCall(target, callOptions) {
      const checked = checkCall(callOptions);
      const capture = await startCapture();
      const { participant, role } = checked;
      const dictation = await attach({ call: target, participant }, role);
      const call = new OhiCall(checked, { dictation, startCapture: capture });
      try {
        await call.start();
      } catch (error) {
        await dictation.leave().catch(() => {});
        throw error;
      }
      calls.add(call);
      call.ended.then(() => calls.delete(call));
      return call;
    },

    /** The device's notices now: `{ id, key, text, tone, params }`. */
    notices: () => notices.list(),
    onNotices: (listener) => notices.onChange(listener),
    dismiss: (id) => notices.dismiss(id),

    dictations: () => shruti.dictations(),
    onDictations: (listener) => shruti.onDictations(listener),
    kept: (o) => shruti.kept(o),
    purge: (dictationId) => shruti.purge(dictationId),
    storageState: () => shruti.storageState(),
    rotateKey: () => shruti.rotateKey(),
    stats: () => shruti.stats(),
    /** Signs the person out on this device; refused with `unsentKept` while sound is unsent. */
    signOut: (o) => shruti.signOut(o),

    async close() {
      await Promise.all([...calls].map((call) => call.stop().catch(() => {})));
      for (const dictation of open) dictation.dispose();
      open.clear();
      return shruti.close();
    },
  };
}
