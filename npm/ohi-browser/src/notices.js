// The device's notices: the room for kept sound, lost keys, evicted rows, storage that may not
// last, and dropped sound. Each comes from shruti-browser's reports and stays until it clears
// (room frees, storage is kept) or the host dismisses it.

import { message } from "./messages.js";

/** Drops the host made itself (purge, sign-out): no notice. */
const DELIBERATE = new Set(["purged", "ownerPurged", "discarded"]);

export class Notices {
  constructor(messages) {
    this.messages = messages;
    this.items = new Map();
    this.listeners = new Set();
  }

  /** Every notice now, oldest first: `{ id, key, text, tone, params }`. */
  list() {
    return [...this.items.values()];
  }

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  changed() {
    for (const listener of this.listeners) {
      try {
        listener(this.list());
      } catch {
        // A listener's own failure never stops the others.
      }
    }
  }

  set(id, key, params = {}) {
    this.items.set(id, { id, ...message(key, params, this.messages) });
    this.changed();
  }

  remove(...ids) {
    let any = false;
    for (const id of ids) any = this.items.delete(id) || any;
    if (any) this.changed();
  }

  /** The host has shown a notice and the person read it. */
  dismiss(id) {
    this.remove(id);
  }

  /** Sanchay's reports (`onJournal`). */
  journal(event) {
    switch (event?.kind) {
      case "keyLost":
        return this.set(`keyLost:${event.dictationId}`, "keyLost", {
          parts: event.parts,
          bytes: event.bytes,
          dictationId: event.dictationId,
        });
      case "evicted":
        return this.set("evicted", "evicted", { whole: event.whole, dictations: event.dictations });
      case "quotaLow":
        this.items.delete("quotaFull");
        return this.set("quotaLow", "quotaLow", quota(event));
      case "quotaFull":
        this.items.delete("quotaLow");
        return this.set("quotaFull", "quotaFull", quota(event));
      case "quotaOk":
        return this.remove("quotaLow", "quotaFull");
      case "ephemeralStorage":
        return this.set("ephemeralStorage", "ephemeralStorage", quota(event));
      default:
        return undefined;
    }
  }

  /** How the journal's storage stands (`onStorage`). */
  storage(status) {
    const risk = status?.risk;
    const keys = { notPersisted: "notPersisted", low: "storageLow", writeFailed: "writeFailed" };
    const others = Object.values(keys).filter((key) => key !== keys[risk]);
    let gone = false;
    for (const key of others) gone = this.items.delete(key) || gone;
    if (keys[risk]) this.set(keys[risk], keys[risk], { ...status });
    else if (gone) this.changed();
  }

  /** Rows dropped from the device journal (`onDropped`); a drop the host made is not told. */
  dropped(dropped) {
    if (!dropped || DELIBERATE.has(dropped.reason)) return;
    this.set(`dropped:${dropped.dictationId}`, "dropped", { ...dropped });
  }
}

function quota(event) {
  const { usageBytes, quotaBytes, softCapBytes, hardCapBytes, persisted } = event;
  return { usageBytes, quotaBytes, softCapBytes, hardCapBytes, persisted };
}
