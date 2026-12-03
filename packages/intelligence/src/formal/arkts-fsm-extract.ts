// @code-analyzer/intelligence — R-212: the EIGHTH extraction class. A state machine extracted from
// a real ArkTS / ArkUI reducer is spoken only when the language-neutral replay oracle (R-200,
// extended with a multi-line guard in R-207) grounds every hop of its counterexample in the bytes
// still on disk.
//
// **Why this is a small, additive class.** R-198's `crossCheck`, R-200's `replayCounterexample` and
// `verifyExtractedFsm` are deliberately language-neutral: they trust an `ExtractedFsm` only after
// re-reading source bytes. The false-positive risk lives in EXTRACTION, so this module adds only an
// ArkTS reader and reuses that exact oracle — a plausible-but-wrong invariant is still refused.
// No new decision logic, no LLM, no network, no second oracle.
//
// **The genuine language difference.** ArkTS (HarmonyOS ArkUI) does not name its machine variable
// `state`. It declares it with the `@State` decorator and an ARBITRARY field name:
//   `    @State currentState: PayState = PayState.IDLE;`   <- machine variable declaration
//   `            case PayState.IDLE:`                      <- guard line (enum-qualified, UPPER_SNAKE)
//   `                this.currentState = PayState.PAYING;` <- primary line (must end with `;`)
// The reader INFERS the set of machine-variable field names from `@State <field>:` declarations; an
// assignment to any other field is not a state transition. This is the FIRST reader whose variable
// name is not the literal `state`/`self.state`/`this.state`, proving the R-207 guard and the R-200
// oracle are independent of what the machine variable is CALLED — the field name never enters the
// FSM state set, only the enum constants do. The case label is dot-AFTER-qualifier
// (`case PayState.IDLE:`), the opposite of Swift's dot-before (`case .idle:`); the R-207 guard keys
// off a "separate label line" primitive, not a specific spelling. Bare constants (`case IDLE:`) and
// the single-line `case PayState.IDLE: this.currentState = PayState.PAYING;` idiom are also read.
// Seven prior readers' anchors stay byte-for-byte unchanged.
//
// **What is read.** `@State` field declarations, then `case (Enum.)?FROM:` with an assignment
// `this.<field> = (Enum.)?TO;` on the next line (guard) or the same line (inline). Only assignments
// to an inferred `@State` field become transitions. Invariants are DECLARED by the caller — never
// guessed from code (spec §6.3).
//
// **Honest boundary.** One extraction class (ArkUI @State-field enum switch); no WASM engine, no
// liveness, no new surface. The other seven readers' spellings are intentionally NOT read here —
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
 * An ArkTS `@State` field declaration: `@State currentState: PayState = ...`. Group 1 is the
 * machine-variable field name. Only assignments to one of these fields are state transitions.
 */
const ARKTS_STATE_FIELD = /@State\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*:/g;
/**
 * An ArkTS `case` clause on its own line; group 1 is the UPPER_SNAKE_CASE enum constant with an
 * optional enum qualifier stripped (`PayState.IDLE` -> `IDLE`). Requires the line to END with `:` so
 * a same-line inline form cannot be mistaken for a two-line guard.
 */
const ARKTS_CASE_GUARD = /^\s*case\s+(?:[A-Z]\w*\.)?([A-Z][A-Z0-9_]*)\s*:\s*$/;
/**
 * The state assignment on a following line: `this.currentState = PayState.PAYING;` with an optional
 * enum qualifier on the destination and a REQUIRED terminating semicolon. Group 1 is the field
 * name (checked against the inferred `@State` set), group 2 is the destination enum constant.
 */
const ARKTS_STATE_ASSIGN =
  /^\s*this\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:[A-Z]\w*\.)?([A-Z][A-Z0-9_]*)\s*;\s*$/;
/**
 * The single-line idiom `case PayState.IDLE: this.currentState = PayState.PAYING;`. Group 1 is
 * `from`, group 2 is the field name, group 3 is `to`. This form needs no separate guard line.
 */
const ARKTS_INLINE =
  /^\s*case\s+(?:[A-Z]\w*\.)?([A-Z][A-Z0-9_]*)\s*:\s*this\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:[A-Z]\w*\.)?([A-Z][A-Z0-9_]*)\s*;\s*$/;

/**
 * Collect the machine-variable field names from `@State <field>:` declarations. A reducer with no
 * `@State` field declares no machine variable, so nothing is extracted — an honest boundary rather
 * than a guess that the variable is named `state`.
 */
function inferStateFields(source: string): Set<string> {
  const fields = new Set<string>();
  for (const match of source.matchAll(ARKTS_STATE_FIELD)) {
    fields.add(match[1]!);
  }
  return fields;
}

/**
 * Extract a finite-state machine from a real ArkTS / ArkUI `@State` reducer.
 *
 * The `@State` field names are inferred first. A `case (Enum.)?FROM:` clause opens a pending case;
 * the next line that assigns an inferred `@State` field closes it as one guarded transition. The
 * single-line `case …: this.<field> = …;` idiom yields one unguarded anchor. A case whose body never
 * assigns a `@State` field, or a case that is never opened, is skipped. States are the union of the
 * initial state, every label and every assignment target, sorted so the IR is deterministic. The
 * field names never enter the state set. Invariants are exactly what the caller declared.
 */
export function extractArktsFsm(input: VerifySourceInput): ExtractedFsm {
  const stateFields = inferStateFields(input.source);
  const lines = input.source.split('\n');
  const transitions: FsmTransition[] = [];
  const anchors: SourceAnchor[] = [];
  const states = new Set<string>([input.initial]);

  let pendingFrom: string | undefined;
  let pendingGuardLine = 0;
  let pendingGuardText = '';

  lines.forEach((rawLine, index) => {
    // Single-line idiom first: both ends on one line, no guard.
    const inline = ARKTS_INLINE.exec(rawLine);
    if (inline !== null) {
      const from = inline[1]!;
      const field = inline[2]!;
      if (!stateFields.has(field)) return;
      const to = inline[3]!;
      states.add(from);
      states.add(to);
      transitions.push({ from, to, label: `${from}->${to}` });
      anchors.push({ file: input.file, line: index + 1, text: rawLine.trim(), from, to });
      return;
    }
    // A two-line case clause opens (or reopens) a pending guard.
    const guard = ARKTS_CASE_GUARD.exec(rawLine);
    if (guard !== null) {
      pendingFrom = guard[1]!;
      pendingGuardLine = index + 1;
      pendingGuardText = rawLine.trim();
      return;
    }
    if (pendingFrom === undefined) return;
    const assign = ARKTS_STATE_ASSIGN.exec(rawLine);
    if (assign === null) return;
    const field = assign[1]!;
    if (!stateFields.has(field)) return;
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
 * Re-read ArkTS source bytes and ground every hop (assignment line AND, when present, case guard
 * line). Delegates to the R-200 oracle so all extraction classes share ONE replay implementation.
 */
export function replayArktsCounterexample(
  counterexample: readonly string[],
  extracted: ExtractedFsm,
  source: string,
): ReplayOutcome {
  return replayCounterexample(counterexample, extracted, source);
}

/**
 * The ArkTS public entry: extract, then let the shared oracle sign and replay. A grounded finding
 * is spoken only when every hop is still literally in the bytes read at verification time.
 */
export function verifyArktsSourceFsm(input: VerifySourceInput, cap?: number): SourceFsmVerdict {
  return verifyExtractedFsm(extractArktsFsm(input), input.replaySource ?? input.source, cap);
}

// Re-exported so an ArkTS caller can name a grounded hop without importing the TypeScript module.
export type { GroundedHop };
