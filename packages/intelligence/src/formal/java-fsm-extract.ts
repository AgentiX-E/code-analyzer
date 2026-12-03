// @code-analyzer/intelligence — R-206: the SECOND extraction class. A state machine extracted from
// a real Java enum/switch reducer is spoken only when the language-neutral replay oracle (R-200)
// grounds every hop of its counterexample in the bytes still on disk.
//
// **Why this is a small, additive class.** R-200's `crossCheck`, `replayCounterexample` and
// `verifyExtractedFsm` are deliberately language-neutral: they trust an `ExtractedFsm` only after
// re-reading source bytes. The false-positive risk lives in EXTRACTION, so this module adds only a
// Java reader and reuses that exact oracle — a plausible-but-wrong invariant is still refused. No
// new decision logic, no LLM, no network, no second oracle.
//
// **What is read (both spellings occur in real Java).**
//   - colon form:      `case IDLE: state = PayState.PAYING; break;`
//   - arrow form 14+:  `case IDLE -> state = PAYING;`
//   destination may be bare (`PAYING`) or enum-qualified (`PayState.PAYING`), receiver `state` or
//   `this.state`. Invariants are DECLARED by the caller — never guessed from code (spec §6.3).
//
// **Honest boundary.** One extraction class (enum switch-on-state); no WASM engine, no liveness, no
// MCP/CLI/PR surface added here (the existing surfaces select the class by a `language` field). The
// TypeScript string-case spelling is intentionally NOT read — that belongs to the F2 reader, not here.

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
 * A Java `case LABEL:` or `case LABEL ->` at the start of a line; group 1 is the enum constant, the
 * rest is the case body. `case 'label':` (the TypeScript spelling) does not match — honest boundary.
 */
const JAVA_CASE_LINE = /^\s*case\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::|->)\s*(.*)$/;
/**
 * The state assignment in a Java case body: `state = PAYING`, `this.state = PayState.PAYING`, etc.
 * Group 1 is the destination enum constant; an optional `EnumName.` qualifier is skipped.
 */
const JAVA_STATE_ASSIGN =
  /(?:this\.)?state\s*=\s*(?:[A-Za-z_$][A-Za-z0-9_$]*\.)?([A-Za-z_$][A-Za-z0-9_$]*)\s*;/;

/**
 * Extract a finite-state machine from a real Java enum switch reducer.
 *
 * Each `case FROM` whose body assigns `state = TO` becomes one transition and one source anchor.
 * States are the union of the initial state, every case label and every assignment target, sorted
 * so the IR is deterministic. Invariants are exactly what the caller declared.
 */
export function extractJavaFsm(input: VerifySourceInput): ExtractedFsm {
  const lines = input.source.split('\n');
  const transitions: FsmTransition[] = [];
  const anchors: SourceAnchor[] = [];
  const states = new Set<string>([input.initial]);

  lines.forEach((rawLine, index) => {
    const caseMatch = JAVA_CASE_LINE.exec(rawLine);
    if (caseMatch === null) return;
    const from = caseMatch[1]!;
    const assign = JAVA_STATE_ASSIGN.exec(caseMatch[2]!);
    if (assign === null) return;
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
    });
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
 * Re-read Java source bytes and ground every hop of a counterexample. Delegates to the R-200 oracle
 * so both extraction classes share ONE replay implementation — a fix to the oracle fixes both.
 */
export function replayJavaCounterexample(
  counterexample: readonly string[],
  extracted: ExtractedFsm,
  source: string,
): ReplayOutcome {
  return replayCounterexample(counterexample, extracted, source);
}

/**
 * The Java public entry: extract, then let the shared oracle sign and replay. A grounded finding is
 * spoken only when every hop is still literally in the bytes read at verification time.
 */
export function verifyJavaSourceFsm(input: VerifySourceInput, cap?: number): SourceFsmVerdict {
  return verifyExtractedFsm(extractJavaFsm(input), input.replaySource ?? input.source, cap);
}

// Re-exported so a Java caller can name a grounded hop without importing the TypeScript module.
export type { GroundedHop };
