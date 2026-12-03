// @code-analyzer/intelligence — R-208: the FOURTH extraction class. A state machine extracted from
// a real Groovy switch reducer is spoken only when the language-neutral replay oracle (R-200,
// extended with a multi-line guard in R-207) grounds every hop of its counterexample in the bytes
// still on disk.
//
// **Why this is a small, additive class.** R-198's `crossCheck`, R-200's `replayCounterexample` and
// `verifyExtractedFsm` are deliberately language-neutral: they trust an `ExtractedFsm` only after
// re-reading source bytes. The false-positive risk lives in EXTRACTION, so this module adds only a
// Groovy reader and reuses that exact oracle — a plausible-but-wrong invariant is still refused.
// No new decision logic, no LLM, no network, no second oracle.
//
// **The genuine language difference.** Groovy (Gradle/Jenkins idiom) writes state labels as
// DOUBLE-quoted strings with the assignment on the NEXT line:
//   `            case "IDLE":`             <- guard line (carries `from`)
//   `                state = "PAYING"`      <- primary line (carries `to`)
// TypeScript (R-200) uses single quotes on one line; Java (R-206) uses a bare enum on one line;
// Python (R-207) uses an enum on two lines. Groovy is the first DOUBLE-quoted, two-line reader. It
// reuses the R-207 `guard` on `SourceAnchor` unchanged — a SECOND language proving the guard is
// language-neutral, not a Python-only accommodation. A drifted `case "IDLE":` is refused just like
// a drifted assignment, while TypeScript/Java anchors (no guard) stay byte-for-byte unchanged.
//
// **What is read.** `case "LABEL":` with the state assignment `state = "TO"` / `this.state = "TO"`
// on a following line. Invariants are DECLARED by the caller — never guessed from code (spec §6.3).
//
// **Honest boundary.** One extraction class (switch-on-double-quoted-string-state); no WASM engine,
// no liveness, no new surface. The single-quote TypeScript case, the Java same-line enum case and
// the Python enum case are intentionally NOT read here — each belongs to its own reader.

import { replayCounterexample, verifyExtractedFsm } from './fsm-extract.js';

import type { FsmTransition } from './cross-check.js';
import type {
  ExtractedFsm,
  GroundedHop,
  ReplayOutcome,
  SourceAnchor,
  SourceFsmVerdict,
  VerifySourceInput,
} from './fsm-extract.js';

export type { FsmInvariant, SourceFsmVerdict, VerifySourceInput } from './fsm-extract.js';

/**
 * A Groovy `case "LABEL":` line; group 1 is the double-quoted state name. Requires the line to end
 * with the colon so a same-line Java/single-quote form cannot be mistaken for a Groovy case guard.
 */
const GROOVY_CASE_LINE = /^\s*case\s+"([^"]+)"\s*:\s*$/;
/**
 * The state assignment inside a case body: `state = "TO"` or `this.state = "TO"`. Group 1 is the
 * destination state name (double-quoted, like the label).
 */
const GROOVY_STATE_ASSIGN = /^\s*(?:this\.)?state\s*=\s*"([^"]+)"\s*$/;

/**
 * Extract a finite-state machine from a real Groovy switch reducer.
 *
 * A `case "FROM":` label opens a pending case; the next line that is a state assignment closes it
 * as one transition and one guarded anchor. A case whose body never assigns state (a guard-only
 * case) is skipped. States are the union of the initial state, every case label and every
 * assignment target, sorted so the IR is deterministic. Invariants are exactly what the caller
 * declared.
 */
export function extractGroovyFsm(input: VerifySourceInput): ExtractedFsm {
  const lines = input.source.split('\n');
  const transitions: FsmTransition[] = [];
  const anchors: SourceAnchor[] = [];
  const states = new Set<string>([input.initial]);

  let pendingFrom: string | undefined;
  let pendingGuardLine = 0;
  let pendingGuardText = '';

  lines.forEach((rawLine, index) => {
    const caseMatch = GROOVY_CASE_LINE.exec(rawLine);
    if (caseMatch !== null) {
      pendingFrom = caseMatch[1]!;
      pendingGuardLine = index + 1;
      pendingGuardText = rawLine.trim();
      return;
    }
    if (pendingFrom === undefined) return;
    const assign = GROOVY_STATE_ASSIGN.exec(rawLine);
    if (assign === null) return;
    const from = pendingFrom;
    const to = assign[1]!;
    states.add(from);
    states.add(to);
    transitions.push({ from, to, label: `${from}->${to}` });
    anchors.push({
      file: input.file,
      line: index + 1,
      text: rawLine.trim(),
      from,
      to,
      guard: { line: pendingGuardLine, text: pendingGuardText },
    });
    pendingFrom = undefined;
  });

  return {
    ir: {
      name: input.name,
      initial: input.initial,
      states: [...states].sort(),
      transitions,
      invariants: [...input.invariants],
    },
    anchors,
  };
}

/**
 * Re-read Groovy source bytes and ground every hop (assignment line AND case guard line).
 * Delegates to the R-200 oracle so all extraction classes share ONE replay implementation.
 */
export function replayGroovyCounterexample(
  counterexample: readonly string[],
  extracted: ExtractedFsm,
  source: string,
): ReplayOutcome {
  return replayCounterexample(counterexample, extracted, source);
}

/**
 * The Groovy public entry: extract, then let the shared oracle sign and replay. A grounded finding
 * is spoken only when every hop is still literally in the bytes read at verification time.
 */
export function verifyGroovySourceFsm(input: VerifySourceInput, cap?: number): SourceFsmVerdict {
  return verifyExtractedFsm(extractGroovyFsm(input), input.replaySource ?? input.source, cap);
}

// Re-exported so a Groovy caller can name a grounded hop without importing the TypeScript module.
export type { GroundedHop };
