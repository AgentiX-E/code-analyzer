// @code-analyzer/intelligence — R-207: the THIRD extraction class. A state machine extracted from
// a real Python 3.10+ `match`/`case` reducer is spoken only when the language-neutral replay oracle
// (R-200, extended R-207 with a multi-line guard) grounds every hop of its counterexample in the
// bytes still on disk.
//
// **Why this is a small, additive class.** R-200's `crossCheck`, `replayCounterexample` and
// `verifyExtractedFsm` are deliberately language-neutral: they trust an `ExtractedFsm` only after
// re-reading source bytes. The false-positive risk lives in EXTRACTION, so this module adds only a
// Python reader and reuses that exact oracle — a plausible-but-wrong invariant is still refused.
// No new decision logic, no LLM, no network, no second oracle.
//
// **The genuine language difference.** Unlike TypeScript/Java, Python puts the `case` label and the
// state assignment on DIFFERENT lines:
//   `            case PayState.IDLE:`        <- guard line (carries `from`)
//   `                self.state = PayState.PAYING`   <- primary line (carries `to`)
// R-207 added an optional `guard` to `SourceAnchor`; the shared oracle re-reads BOTH lines. This is
// the smallest honest extension that keeps ONE oracle across all classes.
//
// **What is read.** `case LABEL:` with a bare (`IDLE`) or enum-qualified (`PayState.IDLE`) label;
// the assignment `self.state = TO` / `state = TO` with a bare or qualified destination. Invariants
// are DECLARED by the caller — never guessed from code (spec §6.3).
//
// **Honest boundary.** One extraction class (match-on-state); no WASM engine, no liveness, no new
// surface. TypeScript string cases and Java same-line cases are intentionally NOT read here.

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
 * A Python `case LABEL:` line; group 1 is the last identifier of a possibly enum-qualified label.
 * Requires the line to end with the colon so a Java `case IDLE: state = X;` same-line form is not
 * mistaken for a Python case.
 */
const PY_CASE_LINE = /^\s*case\s+(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)\s*:\s*$/;
/**
 * The state assignment inside a case body: `self.state = TO` or `state = TO`, destination bare or
 * enum-qualified. Group 1 is the destination state name.
 */
const PY_STATE_ASSIGN = /^\s*(?:self\.)?state\s*=\s*(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)\s*(?:#.*)?$/;

/**
 * Extract a finite-state machine from a real Python `match`/`case` reducer.
 *
 * A `case FROM:` label opens a pending case; the next line that is a state assignment closes it as
 * one transition and one guarded anchor. A `case` whose body never assigns state (a guard-only
 * case) is skipped. States are the union of the initial state, every case label and every
 * assignment target, sorted so the IR is deterministic. Invariants are exactly what the caller
 * declared.
 */
export function extractPythonFsm(input: VerifySourceInput): ExtractedFsm {
  const lines = input.source.split('\n');
  const transitions: FsmTransition[] = [];
  const anchors: SourceAnchor[] = [];
  const states = new Set<string>([input.initial]);

  let pendingFrom: string | undefined;
  let pendingGuardLine = 0;
  let pendingGuardText = '';

  lines.forEach((rawLine, index) => {
    const caseMatch = PY_CASE_LINE.exec(rawLine);
    if (caseMatch !== null) {
      pendingFrom = caseMatch[1]!;
      pendingGuardLine = index + 1;
      pendingGuardText = rawLine.trim();
      return;
    }
    if (pendingFrom === undefined) return;
    const assign = PY_STATE_ASSIGN.exec(rawLine);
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
 * Re-read Python source bytes and ground every hop (assignment line AND case guard line).
 * Delegates to the R-200 oracle so all extraction classes share ONE replay implementation.
 */
export function replayPythonCounterexample(
  counterexample: readonly string[],
  extracted: ExtractedFsm,
  source: string,
): ReplayOutcome {
  return replayCounterexample(counterexample, extracted, source);
}

/**
 * The Python public entry: extract, then let the shared oracle sign and replay. A grounded finding
 * is spoken only when every hop is still literally in the bytes read at verification time.
 */
export function verifyPythonSourceFsm(input: VerifySourceInput, cap?: number): SourceFsmVerdict {
  return verifyExtractedFsm(extractPythonFsm(input), input.replaySource ?? input.source, cap);
}

// Re-exported so a Python caller can name a grounded hop without importing the TypeScript module.
export type { GroundedHop };
