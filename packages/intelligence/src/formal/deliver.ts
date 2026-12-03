// @code-analyzer/intelligence — R-203: one public entry that composes the already-gated
// state-machine verdict (R-200) into the four §5.2.9 delivery artefacts in a single call.
//
// **Why this exists.** R-198 signed the decision, R-200 extracted and replay-grounded it,
// R-201 delivered it as SARIF and R-202 rendered the report, the state chart and the replay test.
// Each of those is a pure function over a `SourceFsmVerdict`, but a caller who wants the complete
// deliverable has to assemble a `VerifySourceInput`, a `SarifMeta`, a `ReportMeta` and the `FsmIr`
// itself — four shapes that can drift apart. The chart needs the IR; the verdict needs the source;
// pairing a verdict from one source with an IR from another renders a finding the code no longer
// carries. That is precisely the false-positive this campaign exists to refuse. `deliverFormalVerdict`
// takes ONE source and derives the verdict and the IR from it, so the bundle cannot disagree with
// itself.
//
// **The anti-fabrication invariant across the bundle.** A `SourceFsmVerdict` that is not
// `confirmed-finding` (holds, model-false-positive, disagree, budget-exceeded) yields a delivery
// whose SARIF has zero results, whose report and chart mark no defect, and whose replay test is a
// valid no-defect test. No artefact can speak a finding the gate refused.
//
// **Honest boundary.** This is an orchestration layer over the four existing renderers, not a new
// analysis: it extracts with the same F2 class (switch-on-string-state) as R-200, and it adds no
// MCP/CLI/PR/Web surface, no WASM engine, no liveness check and no second extraction class — F3–F9
// remain. It introduces no model and no provider dependency. No leaderboard F1 is derived from it.

import { createHash } from 'node:crypto';

import { extractArktsFsm, verifyArktsSourceFsm } from './arkts-fsm-extract.js';
import {
  extractFsm,
  verifySourceFsm,
  type ExtractedFsm,
  type SourceFsmVerdict,
  type VerifySourceInput,
} from './fsm-extract.js';
import { extractGroovyFsm, verifyGroovySourceFsm } from './groovy-fsm-extract.js';
import { extractJavaFsm, verifyJavaSourceFsm } from './java-fsm-extract.js';
import { extractJavaScriptFsm, verifyJavaScriptSourceFsm } from './javascript-fsm-extract.js';
import { extractKotlinFsm, verifyKotlinSourceFsm } from './kotlin-fsm-extract.js';
import { extractPythonFsm, verifyPythonSourceFsm } from './python-fsm-extract.js';
import { toMermaidChart, toReaderReport, toReplayTest } from './report.js';
import { fsmTraceV1, toSarifLog } from './sarif.js';
import { extractSwiftFsm, verifySwiftSourceFsm } from './swift-fsm-extract.js';

import type { FsmInvariant } from './cross-check.js';
import type { SarifLog } from './sarif.js';

/**
 * The single input to a formal delivery: the source and its declared rules, plus the identity a
 * caller wants stamped on every artefact. `replaySource` and `cap` are the same verification-time
 * levers `verifySourceFsm` already exposes.
 */
/** Which extraction class reads `source` into the shared language-neutral oracle. */
export type FormalLanguage =
  'typescript' | 'java' | 'javascript' | 'python' | 'groovy' | 'kotlin' | 'swift' | 'arkts';

/**
 * The extraction strategy for one language: one verifier and one IR reader, selected together so a
 * chart can never be drawn from a different language's model than the verdict. Adding a class is a
 * single table row here — the R-200 oracle (crossCheck/replay) stays language-neutral.
 */
interface ExtractionStrategy {
  readonly verify: (input: VerifySourceInput, cap?: number) => SourceFsmVerdict;
  readonly extract: (input: VerifySourceInput) => ExtractedFsm;
}

const STRATEGIES: Readonly<Record<FormalLanguage, ExtractionStrategy>> = {
  typescript: { verify: verifySourceFsm, extract: extractFsm },
  java: { verify: verifyJavaSourceFsm, extract: extractJavaFsm },
  javascript: { verify: verifyJavaScriptSourceFsm, extract: extractJavaScriptFsm },
  python: { verify: verifyPythonSourceFsm, extract: extractPythonFsm },
  groovy: { verify: verifyGroovySourceFsm, extract: extractGroovyFsm },
  kotlin: { verify: verifyKotlinSourceFsm, extract: extractKotlinFsm },
  swift: { verify: verifySwiftSourceFsm, extract: extractSwiftFsm },
  arkts: { verify: verifyArktsSourceFsm, extract: extractArktsFsm },
};

export interface FormalDeliveryInput {
  readonly machine: string;
  readonly file: string;
  readonly source: string;
  readonly replaySource?: string;
  /** Extraction class; defaults to `typescript` (the switch-on-string-state reader, R-200). */
  readonly language?: FormalLanguage;
  readonly initial: string;
  readonly invariants: readonly FsmInvariant[];
  readonly cap?: number;
  readonly toolName: string;
  readonly toolVersion: string;
  readonly informationUri?: string;
  readonly invariantSentences: Readonly<Record<string, string>>;
}

/** The complete, self-consistent §5.2.9 deliverable from one gated verdict. */
export interface FormalDelivery {
  readonly verdict: SourceFsmVerdict;
  readonly hasDefect: boolean;
  /** sha256 of the exact `source` bytes the verdict and chart were derived from. */
  readonly sourceSha: string;
  readonly sarif: SarifLog;
  readonly report: string;
  readonly chart: string;
  readonly replay: string;
  readonly fingerprints: readonly string[];
}

/**
 * Compose all four delivery artefacts from ONE source in one call.
 *
 * The verdict is the R-200 gate; the IR used by the chart is extracted from the same `source`, so
 * a drifted or suppressed verdict cannot be paired with a chart that marks a defect. `sourceSha`
 * pins the bytes for a downstream artifact to reconcile against.
 */
export function deliverFormalVerdict(input: FormalDeliveryInput): FormalDelivery {
  const sourceInput = {
    name: input.machine,
    file: input.file,
    source: input.source,
    ...(input.replaySource === undefined ? {} : { replaySource: input.replaySource }),
    initial: input.initial,
    invariants: input.invariants,
  };
  // One extraction class per delivery: the verdict verifier and the chart's IR reader are selected
  // together, so a chart can never be drawn from a different language's model than the verdict.
  const strategy = STRATEGIES[input.language ?? 'typescript'];
  const verdict = strategy.verify(sourceInput, input.cap);

  // The chart's IR comes from the same source the verdict was computed over — never a caller-
  // supplied IR, which is how a stale model used to render a finding the code no longer carried.
  const ir = strategy.extract({
    name: input.machine,
    file: input.file,
    source: input.source,
    initial: input.initial,
    invariants: input.invariants,
  }).ir;

  const reportMeta = {
    machine: input.machine,
    file: input.file,
    toolName: input.toolName,
    toolVersion: input.toolVersion,
    invariantSentences: input.invariantSentences,
  };
  const sarifMeta = {
    toolName: input.toolName,
    toolVersion: input.toolVersion,
    ...(input.informationUri === undefined ? {} : { informationUri: input.informationUri }),
  };

  const sarif = toSarifLog(verdict, sarifMeta);
  const report = toReaderReport(verdict, reportMeta);
  const chart = toMermaidChart(verdict, ir, reportMeta);
  const replay = toReplayTest(verdict, reportMeta);
  const hasDefect = verdict.kind === 'confirmed-finding';

  const fingerprints =
    verdict.kind === 'confirmed-finding'
      ? verdict.violations.map((v) => fsmTraceV1(v.invariantId, v.counterexample))
      : [];

  return {
    verdict,
    hasDefect,
    sourceSha: createHash('sha256').update(input.source).digest('hex'),
    sarif,
    report,
    chart,
    replay,
    fingerprints,
  };
}
