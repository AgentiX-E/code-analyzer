// @code-analyzer/intelligence — R-210: the SIXTH extraction class. A state machine extracted from
// a real Swift `switch` reducer is spoken only when the language-neutral replay oracle (R-200,
// extended with a multi-line guard in R-207) grounds every hop of its counterexample in the bytes
// still on disk.
//
// **Why this is a small, additive class.** R-198's `crossCheck`, R-200's `replayCounterexample` and
// `verifyExtractedFsm` are deliberately language-neutral: they trust an `ExtractedFsm` only after
// re-reading source bytes. The false-positive risk lives in EXTRACTION, so this module adds only a
// Swift reader and reuses that exact oracle — a plausible-but-wrong invariant is still refused.
// No new decision logic, no LLM, no network, no second oracle.
//
// **The genuine language difference.** Swift writes a state branch as a `case` clause whose label
// is a DOT-PREFIXED lowerCamelCase enum case, on a separate line from the assignment:
//   `        case .idle:`                    <- guard line (carries `from`, shorthand or qualified)
//   `            state = .paying`            <- primary line (carries `to`)
// It also accepts the enum-qualified form `case PayState.idle:` / `self.state = PayState.paying`,
// and the single-line idiom `case .idle: state = .paying`. Swift is the FIRST reader whose state
// names are lowerCamelCase (`idle`, `paying`, `done`) rather than UPPER_SNAKE_CASE — proving the
// R-200 oracle never assumed an uppercase alphabet, and that the R-207 guard keys off a "separate
// label line" (here `case .idle:`, which HAS a `case` keyword AND a colon, unlike Kotlin's arrow
// clause that has NEITHER). TypeScript (R-200) uses `case 'X':` single-quoted uppercase one line;
// Java (R-206) uses `case X:` bare enum one line; Python (R-207) uses `case X:` enum two lines;
// Groovy (R-208) uses `case "X":` double-quoted two lines; Kotlin (R-209) uses `X ->` arrow clause
// two lines. Swift reuses the R-207 `guard` on `SourceAnchor` UNCHANGED — a FOURTH language proving
// the guard is language-neutral across every label spelling seen so far. Two-line branches carry a
// guard; the single-line idiom carries none. The five prior readers' anchors stay byte-for-byte
// unchanged.
//
// **What is read.** `(PayState.)?.idle:` with the assignment `state = .paying` / `self.state =
// PayState.paying` on the following line (guard) or the same line (inline). Invariants are DECLARED
// by the caller — never guessed from code (spec §6.3).
//
// **Honest boundary.** One extraction class (switch-on-dot-prefixed-case-state); no WASM engine, no
// liveness, no new surface. The other five readers' spellings are intentionally NOT read here —
// each belongs to its own reader.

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
 * A Swift `case` clause on its own line; group 1 is the lowerCamelCase state name with an optional
 * enum qualifier (`PayState.`) or dot shorthand stripped. Requires the line to END with `:` so a
 * same-line inline form cannot be mistaken for a two-line guard.
 */
const SWIFT_CASE_GUARD = /^\s*case\s+(?:[A-Z]\w*)?\.([a-z][A-Za-z0-9]*)\s*:\s*$/;
/**
 * The state assignment on a following line: `state = TO` / `self.state = TO`, with an optional
 * enum qualifier or dot shorthand on the destination. Group 1 is the destination state name.
 */
const SWIFT_STATE_ASSIGN = /^\s*(?:self\.)?state\s*=\s*(?:[A-Z]\w*)?\.([a-z][A-Za-z0-9]*)\s*$/;
/**
 * The single-line idiom `case .idle: state = .paying` (or qualified / `self.state`). Group 1 is
 * `from`, group 2 is `to`. This form needs no separate guard line.
 */
const SWIFT_INLINE =
  /^\s*case\s+(?:[A-Z]\w*)?\.([a-z][A-Za-z0-9]*)\s*:\s*(?:self\.)?state\s*=\s*(?:[A-Z]\w*)?\.([a-z][A-Za-z0-9]*)\s*$/;

/**
 * Extract a finite-state machine from a real Swift `switch` reducer.
 *
 * A `case .from:` clause opens a pending case; the next line that is a state assignment closes it
 * as one guarded transition. The single-line `case .from: state = .to` idiom yields one unguarded
 * anchor. A case whose body never assigns state is skipped. States are the union of the initial
 * state, every label and every assignment target, sorted so the IR is deterministic. Invariants are
 * exactly what the caller declared.
 */
export function extractSwiftFsm(input: VerifySourceInput): ExtractedFsm {
  const lines = input.source.split('\n');
  const transitions: FsmTransition[] = [];
  const anchors: SourceAnchor[] = [];
  const states = new Set<string>([input.initial]);

  let pendingFrom: string | undefined;
  let pendingGuardLine = 0;
  let pendingGuardText = '';

  lines.forEach((rawLine, index) => {
    // Single-line idiom first: both ends on one line, no guard.
    const inline = SWIFT_INLINE.exec(rawLine);
    if (inline !== null) {
      const from = inline[1]!;
      const to = inline[2]!;
      states.add(from);
      states.add(to);
      transitions.push({ from, to, label: `${from}->${to}` });
      anchors.push({ file: input.file, line: index + 1, text: rawLine.trim(), from, to });
      return;
    }
    // A two-line case clause opens (or reopens) a pending guard.
    const guard = SWIFT_CASE_GUARD.exec(rawLine);
    if (guard !== null) {
      pendingFrom = guard[1]!;
      pendingGuardLine = index + 1;
      pendingGuardText = rawLine.trim();
      return;
    }
    if (pendingFrom === undefined) return;
    const assign = SWIFT_STATE_ASSIGN.exec(rawLine);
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
 * Re-read Swift source bytes and ground every hop (assignment line AND, when present, case guard
 * line). Delegates to the R-200 oracle so all extraction classes share ONE replay implementation.
 */
export function replaySwiftCounterexample(
  counterexample: readonly string[],
  extracted: ExtractedFsm,
  source: string,
): ReplayOutcome {
  return replayCounterexample(counterexample, extracted, source);
}

/**
 * The Swift public entry: extract, then let the shared oracle sign and replay. A grounded finding
 * is spoken only when every hop is still literally in the bytes read at verification time.
 */
export function verifySwiftSourceFsm(input: VerifySourceInput, cap?: number): SourceFsmVerdict {
  return verifyExtractedFsm(extractSwiftFsm(input), input.replaySource ?? input.source, cap);
}

// Re-exported so a Swift caller can name a grounded hop without importing the TypeScript module.
export type { GroundedHop };
