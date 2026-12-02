// @code-analyzer/intelligence — R-201: a grounded formal finding is delivered as SARIF 2.1.0 with
// a stable fsmTrace/v1 fingerprint, so GitHub code scanning and check runs can consume it.
//
// **Why this exists.** R-200 (`fsm-extract.ts`) decides a `confirmed-finding` only when every
// counterexample hop replays to the source bytes still on disk — but that verdict lived only in a
// JSON gate artifact. A finding nobody can see is a finding nobody acts on. The integrated spec
// (§5.2.9, C-08, C-15) is explicit that SARIF 2.1.0 output with
// `partialFingerprints: { "fsmTrace/v1": … }` is a NET-NEW capability (the repository had zero
// `partialFingerprints` occurrences and no SARIF dependency). This module is that delivery slice.
//
// **The two promises, each independently testable.**
//   1. `fsmTraceV1` is the spec's FNV-1a over `rule + '|' + shortestPath.join('->')`. It is
//      deterministic across runs, sensitive to the rule and to every hop, and needs no library.
//   2. `toSarifLog` emits one error-level result per grounded violation — and ZERO results for
//      every other verdict (holds, model-false-positive, disagree, budget-exceeded). A suppressed
//      or drifted finding can therefore never become a code-scanning alert. locations name the
//      real source file and grounded hop line; message.text is a reader sentence with no
//      INVARIANT/PROPERTY/TLCGet jargon.
//
// **Honest boundary.** This is the SARIF delivery slice of M3 only — no MCP tool, CLI group, PR
// check-run annotation, Web view, WASM engine, liveness check, or second extraction class. Those
// remain F3–F9. No leaderboard F1 is derived from this module.

import type { GroundedViolation, SourceFsmVerdict } from './fsm-extract.js';

/** Caller-supplied identity for the SARIF tool driver. */
export interface SarifMeta {
  readonly toolName: string;
  readonly toolVersion: string;
  readonly informationUri?: string;
}

/** The SARIF 2.1.0 subset this module emits. Types are explicit so the shape cannot drift. */
export interface SarifLog {
  readonly $schema: 'https://json.schemastore.org/sarif-2.1.0.json';
  readonly version: '2.1.0';
  readonly runs: readonly SarifRun[];
}

export interface SarifRun {
  readonly tool: {
    readonly driver: {
      readonly name: string;
      readonly version: string;
      readonly informationUri?: string;
      readonly rules: readonly SarifRule[];
    };
  };
  readonly results: readonly SarifResult[];
}

export interface SarifRule {
  readonly id: string;
  readonly shortDescription: { readonly text: string };
}

export interface SarifResult {
  readonly ruleId: string;
  readonly level: 'error';
  readonly message: { readonly text: string };
  readonly locations?: readonly SarifLocation[];
  readonly partialFingerprints: { readonly 'fsmTrace/v1': string };
}

export interface SarifLocation {
  readonly physicalLocation: {
    readonly artifactLocation: { readonly uri: string };
    readonly region: { readonly startLine: number; readonly snippet?: { readonly text: string } };
  };
}

/** The FNV-1a 32-bit prime and offset basis, as named in the spec. */
const FNV_PRIME = 0x01000193;
const FNV_OFFSET = 0x811c9dc5;

/**
 * The spec's `fsmTrace/v1` fingerprint: FNV-1a over `rule + '|' + path.join('->')`, UTF-8 bytes.
 * Eight lowercase hex digits. Deterministic across runs; any rule or hop change moves it.
 */
export function fsmTraceV1(invariantId: string, counterexample: readonly string[]): string {
  const input = `${invariantId}|${counterexample.join('->')}`;
  const bytes = new TextEncoder().encode(input);
  let hash = FNV_OFFSET;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** A reader sentence naming the path, with no formal-verification jargon (spec §5.2.9). */
function readerMessage(violation: GroundedViolation): string {
  const path = violation.counterexample.join(' → ');
  return `State '${violation.counterexample[0] ?? '?'}' can reach a forbidden condition through ${path}. This path was replayed against the current source and is still present.`;
}

/** One SARIF result for one grounded violation; no physical location when there is no hop. */
function toResult(violation: GroundedViolation): SarifResult {
  const result: SarifResult = {
    ruleId: violation.invariantId,
    level: 'error',
    message: { text: readerMessage(violation) },
    partialFingerprints: {
      'fsmTrace/v1': fsmTraceV1(violation.invariantId, violation.counterexample),
    },
  };
  const hop = violation.groundedHops[0];
  if (hop !== undefined) {
    return {
      ...result,
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: hop.anchor.file },
            region: { startLine: hop.anchor.line, snippet: { text: hop.anchor.text } },
          },
        },
      ],
    };
  }
  return result;
}

/** Distinct rules, in first-appearance order, so the driver declares every emitted ruleId. */
function toRules(violations: readonly GroundedViolation[]): SarifRule[] {
  const seen = new Set<string>();
  const rules: SarifRule[] = [];
  for (const violation of violations) {
    if (seen.has(violation.invariantId)) continue;
    seen.add(violation.invariantId);
    rules.push({
      id: violation.invariantId,
      shortDescription: {
        text: `State machine may reach a condition forbidden by ${violation.invariantId}.`,
      },
    });
  }
  return rules;
}

/**
 * Convert a verdict into a SARIF 2.1.0 log. Only a `confirmed-finding` yields results; every other
 * verdict yields an empty `results` array, so a suppressed or drifted finding is never delivered.
 */
export function toSarifLog(verdict: SourceFsmVerdict, meta: SarifMeta): SarifLog {
  const violations = verdict.kind === 'confirmed-finding' ? verdict.violations : [];
  const results = violations.map(toResult);
  const driver: SarifRun['tool']['driver'] = {
    name: meta.toolName,
    version: meta.toolVersion,
    ...(meta.informationUri === undefined ? {} : { informationUri: meta.informationUri }),
    rules: toRules(violations),
  };
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{ tool: { driver }, results }],
  };
}
