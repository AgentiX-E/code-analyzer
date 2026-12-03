// @code-analyzer/intelligence — R-209: the FIFTH extraction class. A state machine extracted from
// a real Kotlin `when` reducer is spoken only when the language-neutral replay oracle (R-200,
// extended with a multi-line guard in R-207) grounds every hop of its counterexample in the bytes
// still on disk.
//
// **Why this is a small, additive class.** R-198's `crossCheck`, R-200's `replayCounterexample` and
// `verifyExtractedFsm` are deliberately language-neutral: they trust an `ExtractedFsm` only after
// re-reading source bytes. The false-positive risk lives in EXTRACTION, so this module adds only a
// Kotlin reader and reuses that exact oracle — a plausible-but-wrong invariant is still refused.
// No new decision logic, no LLM, no network, no second oracle.
//
// **The genuine language difference.** Kotlin writes a state branch as a `when` ARROW clause with
// NO `case` keyword and NO colon, on a separate line from the assignment:
//   `            PayState.IDLE ->`          <- guard line (carries `from`, enum-qualified or bare)
//   `                state = PayState.PAYING` <- primary line (carries `to`)
// It also has a single-line idiom `PayState.IDLE -> state = PayState.PAYING`. TypeScript (R-200)
// uses `case 'X':` single-quoted one line; Java (R-206) uses `case X:` bare enum one line; Python
// (R-207) uses `case X:` enum two lines; Groovy (R-208) uses `case "X":` double-quoted two lines.
// Kotlin is the first ARROW-clause reader with no `case` token. It reuses the R-207 `guard` on
// `SourceAnchor` UNCHANGED — a THIRD language proving the guard is a language-neutral "separate
// label line" primitive, not tied to the `case …:` spelling. Two-line branches (enum-qualified or
// bare) carry a guard; the single-line arrow idiom carries none. TypeScript/Java/Python/Groovy
// anchors stay byte-for-byte unchanged.
//
// **What is read.** `(PayState.)?LABEL ->` with the assignment `state = (PayState.)?TO` (or
// `this.state = TO`) on the same line (inline) or a following line (guard). Invariants are DECLARED
// by the caller — never guessed from code (spec §6.3).
//
// **Honest boundary.** One extraction class (when-on-arrow-state); no WASM engine, no liveness, no
// new surface. The four `case`-keyword readers are intentionally NOT read here — each belongs to
// its own reader.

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
 * A Kotlin `when` arrow clause on its own line; group 1 is the state name, optional enum qualifier
 * (`PayState.`) stripped. Requires the line to END with `->` so a same-line inline form or a `case`
 keyword cannot be mistaken for a two-line guard. Enum/bare state names are UPPER_SNAKE_CASE.
 */
const KOTLIN_ARROW_GUARD = /^\s*(?:[A-Z]\w*\.)?([A-Z][A-Z0-9_]*)\s*->\s*$/;
/**
 * The state assignment on a following line: `state = TO` / `this.state = TO`, with an optional
 * enum qualifier on the destination. Group 1 is the destination state name.
 */
const KOTLIN_STATE_ASSIGN = /^\s*(?:this\.)?state\s*=\s*(?:[A-Z]\w*\.)?([A-Z][A-Z0-9_]*)\s*$/;
/**
 * The single-line arrow idiom `PayState.IDLE -> state = PayState.PAYING` (or bare / `this.state`).
 * Group 1 is `from`, group 2 is `to`. This form needs no separate guard line.
 */
const KOTLIN_INLINE_ARROW =
  /^\s*(?:[A-Z]\w*\.)?([A-Z][A-Z0-9_]*)\s*->\s*(?:this\.)?state\s*=\s*(?:[A-Z]\w*\.)?([A-Z][A-Z0-9_]*)\s*$/;

/**
 * Extract a finite-state machine from a real Kotlin `when` reducer.
 *
 * A `LABEL ->` arrow clause opens a pending case; the next line that is a state assignment closes it
 * as one guarded transition. The single-line `LABEL -> state = TO` idiom yields one unguarded anchor.
 * An arrow clause whose body never assigns state is skipped. States are the union of the initial
 * state, every label and every assignment target, sorted so the IR is deterministic. Invariants are
 * exactly what the caller declared.
 */
export function extractKotlinFsm(input: VerifySourceInput): ExtractedFsm {
  const lines = input.source.split('\n');
  const transitions: FsmTransition[] = [];
  const anchors: SourceAnchor[] = [];
  const states = new Set<string>([input.initial]);

  let pendingFrom: string | undefined;
  let pendingGuardLine = 0;
  let pendingGuardText = '';

  lines.forEach((rawLine, index) => {
    // Single-line arrow idiom first: both ends on one line, no guard.
    const inline = KOTLIN_INLINE_ARROW.exec(rawLine);
    if (inline !== null) {
      const from = inline[1]!;
      const to = inline[2]!;
      states.add(from);
      states.add(to);
      transitions.push({ from, to, label: `${from}->${to}` });
      anchors.push({ file: input.file, line: index + 1, text: rawLine.trim(), from, to });
      return;
    }
    // A two-line arrow clause opens (or reopens) a pending guard.
    const arrow = KOTLIN_ARROW_GUARD.exec(rawLine);
    if (arrow !== null) {
      pendingFrom = arrow[1]!;
      pendingGuardLine = index + 1;
      pendingGuardText = rawLine.trim();
      return;
    }
    if (pendingFrom === undefined) return;
    const assign = KOTLIN_STATE_ASSIGN.exec(rawLine);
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
 * Re-read Kotlin source bytes and ground every hop (assignment line AND, when present, arrow guard
 * line). Delegates to the R-200 oracle so all extraction classes share ONE replay implementation.
 */
export function replayKotlinCounterexample(
  counterexample: readonly string[],
  extracted: ExtractedFsm,
  source: string,
): ReplayOutcome {
  return replayCounterexample(counterexample, extracted, source);
}

/**
 * The Kotlin public entry: extract, then let the shared oracle sign and replay. A grounded finding
 * is spoken only when every hop is still literally in the bytes read at verification time.
 */
export function verifyKotlinSourceFsm(input: VerifySourceInput, cap?: number): SourceFsmVerdict {
  return verifyExtractedFsm(extractKotlinFsm(input), input.replaySource ?? input.source, cap);
}

// Re-exported so a Kotlin caller can name a grounded hop without importing the TypeScript module.
export type { GroundedHop };
