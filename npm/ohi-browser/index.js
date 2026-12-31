// @fhr-den/ohi-browser: Ohi's browser entry. One call sets up shruti-browser (one dictation per
// target shared by every tab, sound kept sealed on the device) with a preset's defaults and the
// bridge settings of the hub in use; `open(target)` asks the host's own server for the target's
// dictation and attaches to it. Headless: states and notices come in plain words from a table
// the host may replace; nothing is styled. Types: index.d.ts.

import * as shrutiBrowser from "@fhr-den/symlab-shruti-browser";
import { createOhiWith } from "./src/ohi.js";

export { micReadiness, decodeToPcm16, ShrutiBrowserError } from "@fhr-den/symlab-shruti-browser";
export { PRESETS, resolvePreset } from "./src/presets.js";
export { HUBS, hubSettings, plan } from "./src/bridge.js";
export {
  MESSAGES,
  describe,
  describeReadiness,
  describeError,
  processingNotice,
  partsIn,
  fill,
} from "./src/messages.js";
export { sortMessage, liveText, proposeTerms } from "./src/events.js";
export { OhiDictation } from "./src/dictation.js";
export { OhiCall } from "./src/call.js";
export { createOhiWith };

/** Sets Ohi up in this tab. See index.d.ts for every option. */
export function createOhi(options) {
  return createOhiWith(shrutiBrowser, options);
}
