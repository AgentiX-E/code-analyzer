// @code-analyzer/intelligence — R-211: the SEVENTH extraction class. A state machine extracted from
// a real JavaScript `switch` reducer is spoken only when the language-neutral replay oracle (R-200,
// extended with a multi-line guard in R-207) grounds every hop of its counterexample in the bytes
// still on disk.
//
// **Why this is a small, additive class.** R-198's `crossCheck`, R-200's `replayCounterexample` and
// `verifyExtractedFsm` are deliberately language-neutral: they trust an `ExtractedFsm` only after
// re-reading source bytes. The false-positive risk lives in EXTRACTION, so this module adds only a
// JavaScript reader and reuses that exact oracle — a plausible-but-wrong invariant is still refused.
// No new decision logic, no LLM, no network, no second oracle.
//
// **The genuine language difference.** JavaScript writes a state branch as a `case` clause whose
// label is a QUOTED STRING on a separate line from the assignment, with the language's terminating
// semicolon and a `break;` between cases (the Prettier/ESLint idiom):
//   `    case 'idle':`                    <- guard line (carries `from`, single OR double quoted)
//   `      state = 'paying';`             <- primary line (carries `to`, terminating semicolon)
//   `      break;`                        <- separator, carries no state, ignored
// It accepts the `this.state` receiver and both quote styles. JavaScript is the FIRST reader whose
// case label is a quoted string on TWO lines (TypeScript R-200 uses the same `case 'X':` spelling on
// ONE line) and the FIRST to require the terminating semicolon, which is what keeps the other six
// readers' spellings out. It is the FIFTH language to rely on the R-207 `guard` (after Python,
// Groovy, Kotlin, Swift), and proves the guard is neutral to quote style (single here, double in
// Groovy). TypeScript (R-200) uses `case 'X':` single-quoted uppercase one line; Java (R-206) uses
// `case X:` bare enum one line; Python (R-207) uses `case X:` enum two lines; Groovy (R-208) uses
// `case "X":` double-quoted two lines; Kotlin (R-209) uses `X ->` arrow clause two lines; Swift
// (R-210) uses `case .idle:` dot-prefixed lowerCamelCase two lines. The six prior readers' anchors
// stay byte-for-byte unchanged.
//
// **What is read.** `case 'from':` (or `"from"`) on its own line with `state = 'to';` (or
// `this.state = "to";`) on a following line, or the single-line idiom `case 'from': state = 'to';`.
// Invariants are DECLARED by the caller — never guessed from code (spec §6.3).
//
// **Honest boundary.** One extraction class (switch-on-quoted-string-state with a semicolon); no
// WASM engine, no liveness, no new surface. The other six readers' spellings are intentionally NOT
// read here — each belongs to its own reader.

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
 * A JavaScript `case` clause on its own line; group 2 is the quoted state name (single OR double).
 * The `(['"])` / `\1` back-reference requires matching quotes. The trailing `:\s*$` requires the
 * line to END with the colon so a same-line inline form cannot be mistaken for a two-line guard.
 */
const JS_CASE_GUARD = /^\s*case\s+(['"])([^'"]+)\1\s*:\s*$/;
/**
 * The state assignment on a following line: `state = 'to';` / `this.state = "to";`, with the
 * JavaScript terminating semicolon REQUIRED. Group 2 is the destination state name.
 */
const JS_STATE_ASSIGN = /^\s*(?:this\.)?state\s*=\s*(['"])([^'"]+)\1\s*;\s*$/;
/**
 * The single-line idiom `case 'from': state = 'to';` (or `this.state` / double quotes). Group 2 is
 * `from`, group 4 is `to`. This form needs no separate guard line.
 */
const JS_INLINE =
  /^\s*case\s+(['"])([^'"]+)\1\s*:\s*(?:this\.)?state\s*=\s*(['"])([^'"]+)\3\s*;\s*$/;

/**
 * Extract a finite-state machine from a real JavaScript `switch` reducer.
 *
 * A `case 'from':` clause opens a pending case; the next line that is a state assignment closes it
 * as one guarded transition. The single-line `case 'from': state = 'to';` idiom yields one unguarded
 * anchor. A case whose body never assigns state is skipped. States are the union of the initial
 * state, every label and every assignment target, sorted so the IR is deterministic. Invariants are
 * exactly what the caller declared.
 */
export function extractJavaScriptFsm(input: VerifySourceInput): ExtractedFsm {
  const lines = input.source.split('\n');
  const transitions: FsmTransition[] = [];
  const anchors: SourceAnchor[] = [];
  const states = new Set<string>([input.initial]);

  let pendingFrom: string | undefined;
  let pendingGuardLine = 0;
  let pendingGuardText = '';

  lines.forEach((rawLine, index) => {
    // Single-line idiom first: both ends on one line, no guard.
    const inline = JS_INLINE.exec(rawLine);
    if (inline !== null) {
      const from = inline[2]!;
      const to = inline[4]!;
      states.add(from);
      states.add(to);
      transitions.push({ from, to, label: `${from}->${to}` });
      anchors.push({ file: input.file, line: index + 1, text: rawLine.trim(), from, to });
      return;
    }
    // A two-line case clause opens (or reopens) a pending guard.
    const guard = JS_CASE_GUARD.exec(rawLine);
    if (guard !== null) {
      pendingFrom = guard[2]!;
      pendingGuardLine = index + 1;
      pendingGuardText = rawLine.trim();
      return;
    }
    if (pendingFrom === undefined) return;
    const assign = JS_STATE_ASSIGN.exec(rawLine);
    if (assign === null) return;
    const from = pendingFrom;
    const to = assign[2]!;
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
 * Re-read JavaScript source bytes and ground every hop (assignment line AND, when present, case
 * guard line). Delegates to the R-200 oracle so all extraction classes share ONE replay implementation.
 */
export function replayJavaScriptCounterexample(
  counterexample: readonly string[],
  extracted: ExtractedFsm,
  source: string,
): ReplayOutcome {
  return replayCounterexample(counterexample, extracted, source);
}

/**
 * The JavaScript public entry: extract, then let the shared oracle sign and replay. A grounded
 * finding is spoken only when every hop is still literally in the bytes read at verification time.
 */
export function verifyJavaScriptSourceFsm(
  input: VerifySourceInput,
  cap?: number,
): SourceFsmVerdict {
  return verifyExtractedFsm(extractJavaScriptFsm(input), input.replaySource ?? input.source, cap);
}

// Re-exported so a JavaScript caller can name a grounded hop without importing the TypeScript module.
export type { GroundedHop };
