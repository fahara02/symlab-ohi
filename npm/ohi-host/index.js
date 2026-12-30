// @fhr-den/ohi-host: what a host writes its Ohi binding with. Hooks (identify, authorise with a
// typed target, vocabulary), the admin client, the exactly-once committer, the sound sink with
// its archive adapters, Nadi's reports and traces, and term matching through Nighantu.
export { hooksHandler, targetOf } from "./src/hooks.js";
export {
  AdminClient,
  AdminError,
  AdminRefused,
  AdminUnavailable,
  adminError,
  parseMetrics,
} from "./src/admin.js";
export { Committer, StoreError, memoryStore } from "./src/committer.js";
export {
  classify,
  describe,
  phraseKey,
  accountSamples,
  REPORT_KINDS,
  PART_ENDINGS,
} from "./src/commits.js";
export {
  soundSink,
  checkDigests,
  wavBytes,
  SOUND_BYTES_MAX,
  WAV_HEADER_BYTES,
} from "./src/sound.js";
export { fileArchive } from "./src/file-archive.js";
export {
  smritiArchive,
  SmritiError,
  soundLabels,
  checkLabels,
  uploadKey,
} from "./src/smriti-archive.js";
export {
  nadiReports,
  readDeviceStats,
  readAlert,
  childTraceparent,
  parseTraceparent,
  ALERT_BUDGETS,
} from "./src/nadi.js";
export {
  rankTerms,
  mergePriors,
  priorOf,
  VOCABULARY_MAX,
  WORD_CHARS_MAX,
} from "./src/vocabulary.js";
export { termMatcher, withPriors, loadNighantu } from "./src/terms.js";
