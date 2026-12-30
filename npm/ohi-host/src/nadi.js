// Nadi on the host's side: the committer's pull gives each device's `deviceStats` and each
// budget `alert` once; these helpers read them into typed callbacks, and carry the hub's
// traceparent on to the host's own calls (the archive call, a database write) as a child span.

import { randomBytes } from "node:crypto";
import { parseTraceparent } from "./wire.js";

/** The budgets an alert can name: samples lost, duplicates passed, restart over 5 s. */
export const ALERT_BUDGETS = Object.freeze({
  P6: "samples lost",
  P7: "duplicate record lines got through",
  P13: "restart to resumed over 5 s",
});

const num = (value) => (Number.isFinite(value) ? value : null);
const text = (value) => (typeof value === "string" ? value : null);

/**
 * A `deviceStats` item, read: `{ dictationId, tenant, onBehalfOf, traceparent, seq, final,
 * stats }`, `stats` as the device sent it (every field but `seq` optional), or null when the
 * item is not one.
 */
export function readDeviceStats(item) {
  if (item?.kind !== "deviceStats" || item.stats === null || typeof item.stats !== "object") {
    return null;
  }
  return {
    dictationId: text(item.dictationId),
    tenant: text(item.tenant),
    onBehalfOf: text(item.onBehalfOf),
    traceparent: parseTraceparent(item.traceparent)?.value ?? null,
    seq: num(item.stats.seq),
    final: item.stats.final === true,
    stats: item.stats,
  };
}

/**
 * An `alert` item, read: `{ budget, meaning, value, limit, dictationId, part, site }`, or null
 * when the item is not one. A budget this version does not know keeps `meaning` null.
 */
export function readAlert(item) {
  if (item?.kind !== "alert" || typeof item.budget !== "string") return null;
  return {
    budget: item.budget,
    meaning: ALERT_BUDGETS[item.budget] ?? null,
    value: num(item.value),
    limit: num(item.limit),
    dictationId: text(item.dictationId),
    part: num(item.part),
    site: text(item.site),
  };
}

/**
 * A report handler for the committer (`new Committer({ report: nadiReports({...}) })`):
 * `onDeviceStats(stats, item)` and `onAlert(alert, item)` hear their kinds; every other report
 * (lost, soundNotForwarded, lostOnDevice, kinds added later) goes to `onOther(item)`. A callback
 * that throws makes the report fail, and the committer keeps it to try again.
 */
export function nadiReports({ onDeviceStats, onAlert, onOther } = {}) {
  return async (item) => {
    const stats = readDeviceStats(item);
    if (stats) return onDeviceStats ? onDeviceStats(stats, item) : undefined;
    const alert = readAlert(item);
    if (alert) return onAlert ? onAlert(alert, item) : undefined;
    return onOther ? onOther(item) : undefined;
  };
}

/**
 * A child span of the hub's traceparent for the host's next call: the same trace id and flags,
 * a new random parent id. Null when there is no valid parent: then send no traceparent.
 */
export function childTraceparent(parent) {
  const trace = parseTraceparent(parent);
  if (!trace) return null;
  let span;
  do span = randomBytes(8).toString("hex");
  while (/^0+$/.test(span));
  return `00-${trace.traceId}-${span}-${trace.flags}`;
}

export { parseTraceparent };
