// @code-analyzer/verify — the decision trace and boundary-matrix runner from issue #102: every
// gated decision names its gate, subject, operation, target and steps, and carries a digest over
// exactly those fields. A scenario matrix compares the gate's allow/refuse outcome and its typed
// code against what was registered, and counts unexpected allows separately because they are the
// failure a totals table would hide.

import { canonicalJson, digestOf } from './probes.js';

export interface DecisionInput {
  readonly gate: string;
  readonly subject: string;
  readonly operation: string;
  readonly target: string;
}

export interface GateOutcome {
  readonly allow: boolean;
  readonly code: string;
  readonly steps: readonly string[];
}

export interface DecisionTrace extends DecisionInput, GateOutcome {
  readonly digest: string;
}

function requireText(name: string, value: string): void {
  if (value.trim().length === 0) throw new RangeError(`${name} must be a non-empty string`);
}

/** Build a trace whose digest covers every field except the digest itself. */
export function decisionTrace(input: DecisionInput & GateOutcome): DecisionTrace {
  requireText('gate', input.gate);
  requireText('subject', input.subject);
  requireText('operation', input.operation);
  requireText('target', input.target);
  requireText('code', input.code);
  const body = {
    gate: input.gate,
    subject: input.subject,
    operation: input.operation,
    target: input.target,
    allow: input.allow,
    code: input.code,
    steps: input.steps,
  };
  return { ...body, digest: digestOf(body) };
}

export interface DecisionCase extends DecisionInput {
  readonly expect: { readonly allow: boolean; readonly code: string };
}

export type DecisionGate = (input: DecisionInput) => GateOutcome;

export interface DecisionMismatch {
  readonly case: DecisionCase;
  readonly actual: DecisionTrace;
  readonly reason: 'allow' | 'code' | 'both';
}

export interface DecisionMatrixResult {
  readonly total: number;
  readonly traces: readonly DecisionTrace[];
  readonly mismatches: readonly DecisionMismatch[];
  readonly unexpectedAllows: number;
  readonly falseDenies: number;
  readonly accepted: boolean;
}

/**
 * Run every case through `gate`, trace it, and compare outcome and code with the registered ones.
 * An unexpected allow (registered refusal, decided allow) and a false deny (registered allow,
 * decided refusal) are counted by outcome difference, not by code difference.
 */
export function runDecisionMatrix(
  cases: readonly DecisionCase[],
  gate: DecisionGate,
): DecisionMatrixResult {
  const traces: DecisionTrace[] = [];
  const mismatches: DecisionMismatch[] = [];
  let unexpectedAllows = 0;
  let falseDenies = 0;
  for (const entry of cases) {
    const outcome = gate({
      gate: entry.gate,
      subject: entry.subject,
      operation: entry.operation,
      target: entry.target,
    });
    const trace = decisionTrace({
      gate: entry.gate,
      subject: entry.subject,
      operation: entry.operation,
      target: entry.target,
      allow: outcome.allow,
      code: outcome.code,
      steps: outcome.steps,
    });
    traces.push(trace);
    const allowDiffers = trace.allow !== entry.expect.allow;
    const codeDiffers = trace.code !== entry.expect.code;
    if (allowDiffers || codeDiffers) {
      mismatches.push({
        case: entry,
        actual: trace,
        reason: allowDiffers && codeDiffers ? 'both' : allowDiffers ? 'allow' : 'code',
      });
    }
    if (entry.expect.allow === false && trace.allow === true) unexpectedAllows += 1;
    if (entry.expect.allow === true && trace.allow === false) falseDenies += 1;
  }
  return {
    total: cases.length,
    traces,
    mismatches,
    unexpectedAllows,
    falseDenies,
    accepted: mismatches.length === 0,
  };
}

/** The canonical text a report stores: traces sorted by digest, so order of the input cannot leak. */
export function traceLogJson(traces: readonly DecisionTrace[]): string {
  const sorted = [...traces].sort((a, b) => a.digest.localeCompare(b.digest));
  return canonicalJson(sorted);
}
