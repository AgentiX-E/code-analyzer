// @code-analyzer/intelligence — R-200: a state machine extracted from real source is only spoken
// when a replay oracle grounds every hop of its counterexample in the bytes still on disk.
//
// **Why this exists.** R-198 (`cross-check.ts`) decides reachability over a finite-state IR, but
// deliberately refused to extract that IR from source: the probe (`formal-probe/README.md`) and
// the integrated spec (§6.5 layer 4) both say the false-positive risk lives in extraction — a
// plausible-but-wrong invariant is more expensive than a missed finding. This module is the F2
// minimum slice that makes extraction safe: it extracts, then RE-READS the source to verify every
// counterexample hop before it lets the product speak.
//
// **The three steps, each independently testable.**
//   1. `extractFsm` reads a real TypeScript `switch`-on-state reducer (a `case 'X':` whose body
//      assigns `this.state = 'Y'`) into R-198's `FsmIr` plus one `SourceAnchor` per transition.
//      Invariants are DECLARED by the caller — never guessed from code (spec §6.3: a rule is a
//      business `readerSentence`, not a token pattern).
//   2. `replayCounterexample` re-reads the source bytes at each anchor and refuses a hop whose
//      line no longer literally carries `case 'from'` and the assignment to `'to'`. It does NOT
//      trust the IR it is checking: a stale IR or an edited line yields `model-false-positive`.
//   3. `verifySourceFsm` wires extract → crossCheck → replay into one public verdict. A drifted
//      source (`replaySource` differs from the extraction `source`) is the real time-of-check /
//      time-of-use gap a PR review faces; it downgrades instead of posting a stale finding.
//
// **Honest boundary.** This is one of the spec's five extraction classes (switch-on-string-state);
// no WASM engine, no liveness, no MCP/CLI/PR/SARIF surface. Those are F3–F9 and are not claimed.

import {
  crossCheck,
  type CrossCheckOutcome,
  type Disagreement,
  type FsmIr,
  type FsmInvariant,
  type FsmTransition,
} from './cross-check.js';

export type { FsmInvariant } from './cross-check.js';

/**
 * A transition's anchor into the source it was extracted from.
 *
 * `line`/`text` name the primary line that carries the state assignment. Some languages put the
 * `case` label and the assignment on DIFFERENT lines (Python `match`/`case`, R-207); for those the
 * anchor carries an optional `guard` — an earlier line that must also still carry its text. The
 * shared replay oracle verifies the guard as well, so a drifted label is refused just like a
 * drifted assignment. Single-line languages (TypeScript R-200, Java R-206) leave `guard` unset and
 * behave exactly as before.
 */
export interface SourceAnchor {
  readonly file: string;
  readonly line: number; // 1-based
  readonly text: string; // trimmed source line at extraction time
  readonly from: string;
  readonly to: string;
  /** Optional earlier line (1-based) + its text that grounds the `case` label on a separate line. */
  readonly guard?: { readonly line: number; readonly text: string };
}

/** The IR plus the anchors that let a reader replay it back to source bytes. */
export interface ExtractedFsm {
  readonly ir: FsmIr;
  readonly anchors: readonly SourceAnchor[];
}

/** Caller-declared inputs. `replaySource` is the bytes read at verification time (defaults to source). */
export interface VerifySourceInput {
  readonly name: string;
  readonly source: string;
  readonly replaySource?: string;
  readonly file: string;
  readonly initial: string;
  readonly invariants: readonly FsmInvariant[];
}

/** One grounded hop: the state pair and the source line that still carries it. */
export interface GroundedHop {
  readonly from: string;
  readonly to: string;
  readonly anchor: SourceAnchor;
}

/** Replay outcome: grounded only when every hop is still literally in the source. */
export type ReplayOutcome =
  | { readonly kind: 'grounded'; readonly hops: readonly GroundedHop[] }
  | {
      readonly kind: 'model-false-positive';
      readonly brokenHop: { readonly from: string; readonly to: string };
      readonly reason: string;
    };

/** A violation whose shortest counterexample was replayed to real source lines. */
export interface GroundedViolation {
  readonly invariantId: string;
  readonly counterexample: readonly string[];
  readonly groundedHops: readonly GroundedHop[];
}

/** The single public verdict: speak a finding only when it is grounded. */
export type SourceFsmVerdict =
  | { readonly kind: 'holds'; readonly reachableCount: number }
  | {
      readonly kind: 'confirmed-finding';
      readonly reachableCount: number;
      readonly violations: readonly GroundedViolation[];
    }
  | {
      readonly kind: 'model-false-positive';
      readonly invariantId: string;
      readonly brokenHop: { readonly from: string; readonly to: string };
      readonly reason: string;
    }
  | { readonly kind: 'disagree'; readonly reasons: readonly Disagreement[] }
  | { readonly kind: 'budget-exceeded'; readonly cap: number };

/**
 * `case 'X':` at the start of a line.
 *
 * **The body is the slice after the prefix, and the pattern ends at the colon.** `\s*(.*)$` made the trailing
 * whitespace run and the body capture compete for the same characters, so a `case 'a'` followed by ten thousand spaces
 * and no colon was quadratic in the line length - `js/polynomial-redos`, on a line the source controls. A slice cannot
 * backtrack.
 */
const CASE_PREFIX = /^\s*case[ \t]+'([^']+)'[ \t]*:/u;
/** The state assignment in a case body: `this.state = 'Y'` or `state = 'Y'`. */
const STATE_ASSIGN = /(?:this\.)?state\s*=\s*'([^']+)'/;

/**
 * Extract a finite-state machine from a real TypeScript switch-on-state reducer.
 *
 * Each `case 'from':` whose body assigns `state = 'to'` becomes one transition and one anchor.
 * States are the union of the initial state, every case label and every assignment target, sorted
 * so the IR is deterministic. Invariants are exactly what the caller declared — the extractor
 * never infers a business rule from a token.
 */
export function extractFsm(input: VerifySourceInput): ExtractedFsm {
  const lines = input.source.split('\n');
  const transitions: FsmTransition[] = [];
  const anchors: SourceAnchor[] = [];
  const states = new Set<string>([input.initial]);

  lines.forEach((rawLine, index) => {
    const caseMatch = CASE_PREFIX.exec(rawLine);
    if (caseMatch === null) return;
    const from = caseMatch[1]!;
    const assign = STATE_ASSIGN.exec(rawLine.slice(caseMatch[0].length));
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

  const ir: FsmIr = {
    name: input.name,
    initial: input.initial,
    states: [...states].sort(),
    transitions,
    invariants: [...input.invariants],
  };
  return { ir, anchors };
}

/**
 * Re-read the source bytes and ground every hop of a counterexample.
 *
 * For each adjacent pair `(from, to)` the oracle finds the anchor in the extracted machine and
 * checks the SAME line number in `source` still carries that anchor's text. A missing anchor (a
 * hop that was never extracted) or an edited line (a hop that no longer exists) is a
 * `model-false-positive` with the exact broken hop named — never a finding.
 */
export function replayCounterexample(
  counterexample: readonly string[],
  extracted: ExtractedFsm,
  source: string,
): ReplayOutcome {
  const lines = source.split('\n');
  const hops: GroundedHop[] = [];
  for (let i = 0; i + 1 < counterexample.length; i += 1) {
    const from = counterexample[i]!;
    const to = counterexample[i + 1]!;
    const anchor = extracted.anchors.find((a) => a.from === from && a.to === to);
    if (anchor === undefined) {
      return {
        kind: 'model-false-positive',
        brokenHop: { from, to },
        reason: `hop ${from}->${to} was never extracted from the source`,
      };
    }
    const line = lines[anchor.line - 1];
    if (line === undefined || !line.includes(anchor.text)) {
      return {
        kind: 'model-false-positive',
        brokenHop: { from, to },
        reason: `hop ${from}->${to} no longer appears at source line ${anchor.line}`,
      };
    }
    // Language-neutral multi-line grounding: when the extractor declared a separate `case` line,
    // re-read it too. A `guard` line always precedes the assignment line, so if the primary line
    // existed the guard line exists — a non-null assertion, never an unreachable fallback.
    if (anchor.guard !== undefined) {
      const guardLine = lines[anchor.guard.line - 1]!;
      if (!guardLine.includes(anchor.guard.text)) {
        return {
          kind: 'model-false-positive',
          brokenHop: { from, to },
          reason: `hop ${from}->${to} guard no longer appears at source line ${anchor.guard.line}`,
        };
      }
    }
    hops.push({ from, to, anchor });
  }
  return { kind: 'grounded', hops };
}

/**
 * The language-neutral verification core: given an extracted machine and the bytes read at
 * verification time, let the two engines sign it and replay every violation against those bytes.
 * A finding is spoken only when all its hops ground. This is the ONE oracle every extraction class
 * (TypeScript R-200, Java R-206, ...) delegates to — extraction may differ, trust never does.
 */
export function verifyExtractedFsm(
  extracted: ExtractedFsm,
  replaySource: string,
  cap?: number,
): SourceFsmVerdict {
  const signed: CrossCheckOutcome = crossCheck(extracted.ir, cap);
  if (signed.kind !== 'agree') return signed;

  const violations: GroundedViolation[] = [];
  for (const violation of signed.violations) {
    const replay = replayCounterexample(violation.counterexample, extracted, replaySource);
    if (replay.kind !== 'grounded') {
      return {
        kind: 'model-false-positive',
        invariantId: violation.invariantId,
        brokenHop: replay.brokenHop,
        reason: replay.reason,
      };
    }
    violations.push({
      invariantId: violation.invariantId,
      counterexample: violation.counterexample,
      groundedHops: replay.hops,
    });
  }

  if (violations.length === 0) return { kind: 'holds', reachableCount: signed.reachableCount };
  return { kind: 'confirmed-finding', reachableCount: signed.reachableCount, violations };
}

/**
 * The TypeScript public entry: extract from a switch-on-string-state reducer, then delegate to the
 * shared oracle at the bytes read at verification time (`replaySource`, defaulting to `source`).
 */
export function verifySourceFsm(input: VerifySourceInput, cap?: number): SourceFsmVerdict {
  return verifyExtractedFsm(extractFsm(input), input.replaySource ?? input.source, cap);
}
