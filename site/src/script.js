// What the page's simulated call says, and the conformance kit's checks, as plain data.
//
// A line is "<speaker>|<words>", and {Term|guess} marks a key term: the recognisers hear "Term"
// when the host's vocabulary hook named it, and "guess" when there was no vocabulary.

/** The five hooks a project brings, in the order the hub needs them. */
export const CORDS = ["identify", "authorise", "vocabulary", "commit", "archive"];

/** One cord's plate: what it asks, and what the hub does without it. */
export const CORD_NOTES = {
  identify: {
    asks: "Who is speaking?",
    missing: "The hub refuses the hello (401). It never guesses who is speaking.",
  },
  authorise: {
    asks: "May they open this?",
    missing: "No answer is a no: { allow: false, reason: \"hostError\" }. Nothing opens.",
  },
  vocabulary: {
    asks: "Which words matter?",
    missing: "Optional. The dictation runs, but the recognisers guess at names.",
  },
  commit: {
    asks: "Store each event once.",
    missing: "The hub holds every committed event in its journal and waits for an ack.",
  },
  archive: {
    asks: "Keep the sound.",
    missing: "The hub keeps each part's sound in its spool and posts it again later.",
  },
};

/** A meeting note in an office, said by two people. */
export const SCRIPT = [
  "1|Meeting note, Thursday, the north office.",
  "1|Present: Ines {Halvorsen|Hal Versen}, Tomas {Brekke|Brecky} and the facilities team.",
  "2|The {Kestrel|Castrol} roof works start on the fourteenth.",
  "1|{Halvorsen|Hal Versen} orders the {Larchwood|large wood} panels by Friday.",
  "2|Budget line forty-two stays as agreed.",
  "2|{Brekke|Brecky} wants a second quote from {Ostmark|east mark}.",
  "1|Next meeting: Thursday the twentieth, room three.",
  "1|End of note.",
];

/** The vocabulary the page's binding answers. */
export const TERMS = ["Halvorsen", "Brekke", "Kestrel", "Larchwood", "Ostmark"];

/** The checks of @fhr-den/ohi-conformance: id, the cords each needs, what it checks. */
const CHECK_ROWS = [
  ["H01-identify", "identify", "identify refuses a call without the hub's token (401)"],
  ["H01-authorise", "authorise", "authorise refuses a call without the hub's token (401)"],
  ["H01-vocabulary", "vocabulary", "vocabulary refuses a call without the hub's token (401)"],
  ["H02", "identify", "identify refuses an unknown ticket"],
  ["H03", "identify", "identify names a known ticket's principal"],
  ["H04", "identify", "a ticket works once"],
  ["H05", "identify", "identify refuses a body that does not fit"],
  ["H06", "authorise", "authorise says no to an ask it does not know"],
  ["H07", "authorise", "authorise answers 200, allow a boolean, a short reason"],
  ["H08", "authorise", "authorise refuses a dictation the caller has no right to"],
  ["H09", "authorise", "authorise never allows a body without a principal"],
  ["H10", "authorise", "authorise allows the open it says it allows"],
  ["H11", "vocabulary", "vocabulary answers at most 200 words of 1 to 64 characters"],
  ["H12", "vocabulary", "the hub's traceparent reaches the vocabulary callback"],
  ["H13", "identify authorise vocabulary", "every hook answers within the hub's timeout"],
  ["S01", "archive", "the sink refuses a part without the hub's token"],
  ["S02", "archive", "a body whose Shruti-Sha256 differs is refused"],
  ["S03", "archive", "samples whose Shruti-Sound-Sha256 differs are refused"],
  ["S04", "archive", "nothing was kept from the refused posts"],
  ["S05", "archive", "the sink keeps a part and answers 2xx (or 410)"],
  ["S06", "archive", "the part was kept before the 2xx"],
  ["S07", "archive", "the hub's traceparent reached the archive"],
  ["S08", "archive", "the same part posted again is answered the same"],
  ["S09", "archive", "a part without a part number is refused"],
  ["C01", "commit", "every event stored once, in seq order, acked to the last"],
  ["C02", "commit", "events given again after lost acks are stored once"],
  ["C03", "commit", "a crash before the ack resumes with none lost, none doubled"],
  ["C04", "commit", "kinds it does not know are passed by, later events stored"],
  ["C05", "commit", "the commits' traceparent is kept with the stored events"],
];

/** The checks, as { id, needs: [cord], text }. */
export const CHECKS = CHECK_ROWS.map(([id, needs, text]) =>
  ({ id, needs: needs.split(" "), text }));

/** Whether a check passes in the page: every cord it needs is plugged in. */
export function checkPasses(check, wired) {
  return check.needs.every((cord) => wired[cord]);
}
