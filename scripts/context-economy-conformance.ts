// @code-analyzer — the context-economy projection is pinned by a versioned corpus, not by a memory
//
// **Why a committed corpus next to a committed expectation.** A unit assertion about a literal compressor can move with
// the code that changed it. An input on disk and an output on disk cannot: the same corpus must produce the same
// projection receipts and the same fallback reasons byte for byte, and a drift fails here with the first field that
// moved. The pattern is borrowed from TokenWise's `conformance/economy` (R-267) and mirrors `arch:conformance`.
//
// **Usage**
//
//     pnpm conformance:context-economy            # check the committed expectation and record
//     pnpm conformance:context-economy -- --write # regenerate, deliberately, and review the diff

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CONTEXT_ECONOMY_INVARIANTS,
  admitCheckpoint,
  admitRuleProposal,
  projectContext,
  recallOf,
  type Compressor,
  type RuleObservation,
} from '../packages/intelligence/src/context-economy/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CORPUS_PATH = resolve(HERE, '../conformance/context-economy/corpus.json');
const EXPECTED_PATH = resolve(HERE, '../conformance/context-economy/expected.v1.json');
const RECORD_PATH = resolve(HERE, '../benchmarks/context-economy-conformance.json');

export interface CorpusCase {
  readonly id: string;
  readonly kind: 'project' | 'checkpoint' | 'recall' | 'rule-proposal';
  readonly input?: string;
  readonly compressor?: string;
  readonly mode?: 'disabled' | 'observe' | 'enforce';
  readonly minimumSavedTokens?: number;
  readonly checkpoint?: string;
  readonly query?: string;
  readonly limitBytes?: number;
  readonly holdBackRatio?: number;
  readonly minimumSaving?: number;
  readonly observations?: readonly RuleObservation[];
}

export interface ContextEconomyCorpus {
  readonly version: number;
  readonly measuredAt: string;
  readonly cases: readonly CorpusCase[];
}

type CaseResult = Record<string, unknown> & { readonly id: string; readonly kind: string };

export interface ContextEconomyExpectation {
  readonly version: number;
  readonly cases: readonly CaseResult[];
}

/** The deterministic split of an original into byte-offset spans that the line-filter compressor keeps. */
function lineSpans(original: string, keep: (line: string) => boolean): CompressionResult {
  const lines = original.split('\n');
  const kept: string[] = [];
  const spans: Array<{ from: number; to: number; sourceFrom: number; sourceTo: number }> = [];
  let outputOffset = 0;
  let sourceOffset = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] ?? '';
    const withNewline = index < lines.length - 1 ? `${raw}\n` : raw;
    const bytes = Buffer.byteLength(withNewline, 'utf8');
    if (keep(raw)) {
      spans.push({
        from: outputOffset,
        to: outputOffset + bytes,
        sourceFrom: sourceOffset,
        sourceTo: sourceOffset + bytes,
      });
      kept.push(withNewline);
      outputOffset += bytes;
    }
    sourceOffset += bytes;
  }
  return { text: kept.join(''), spans };
}

interface CompressionResult {
  readonly text: string;
  readonly spans: readonly { from: number; to: number; sourceFrom: number; sourceTo: number }[];
}

/** The small named compressors the corpus speaks through, kept deterministic and side-effect free. */
export function compressorByName(name: string): Compressor {
  switch (name) {
    case 'drop-debug-lines':
      return (original) => lineSpans(original, (line) => !line.startsWith('[debug]'));
    case 'prefix-marker':
      return (original) => ({ text: `COMPACTED\n${original}`, spans: [] });
    case 'identity-copy':
      return (original) => ({ text: original, spans: [] });
    case 'lying-spans':
      return (original) => {
        const result = lineSpans(original, (line) => !line.startsWith('[debug]'));
        // Probe the first kept span from one byte later: same length, different bytes, still in range.
        return {
          text: result.text,
          spans: result.spans.map((span, index) =>
            index === 0
              ? { ...span, sourceFrom: span.sourceFrom + 1, sourceTo: span.sourceTo + 1 }
              : span,
          ),
        };
      };
    case 'invalid-spans':
      return (original) => {
        const text = original.slice(0, Math.max(0, original.length - 2));
        return { text, spans: [{ from: 0, to: 1, sourceFrom: -1, sourceTo: 0 }] };
      };
    case 'throw':
      return () => {
        throw new Error('the compressor is unavailable');
      };
    case 'drop-tail-lines':
      return (original) => lineSpans(original, (line) => !line.startsWith('[tail]'));
    default:
      throw new Error(`unknown compressor: ${name}`);
  }
}

function resultOf(row: CorpusCase): CaseResult {
  if (row.kind === 'project') {
    const result = projectContext(row.input ?? '', compressorByName(row.compressor ?? ''), {
      ...(row.mode === undefined ? {} : { mode: row.mode }),
      ...(row.minimumSavedTokens === undefined
        ? {}
        : { minimumSavedTokens: row.minimumSavedTokens }),
    });
    return {
      id: row.id,
      kind: row.kind,
      outcome: result.receipt.outcome,
      reason: result.receipt.reason,
      originalBytes: result.receipt.originalBytes,
      projectedBytes: result.receipt.projectedBytes,
      savedBytes: result.receipt.savedBytes,
      originalTokens: result.receipt.originalTokens,
      projectedTokens: result.receipt.projectedTokens,
      spansChecked: result.receipt.spansChecked,
      textIsOriginal: result.text === (row.input ?? ''),
      projectedSha256:
        result.receipt.outcome === 'projected'
          ? createHash('sha256').update(result.text, 'utf8').digest('hex').slice(0, 16)
          : null,
    };
  }
  if (row.kind === 'checkpoint') {
    const result = admitCheckpoint(row.input ?? '', row.checkpoint ?? '');
    return {
      id: row.id,
      kind: row.kind,
      outcome: result.receipt.outcome,
      reason: result.receipt.reason,
      originalBytes: result.receipt.originalBytes,
      projectedBytes: result.receipt.projectedBytes,
      savedBytes: result.receipt.savedBytes,
      selected: result.text === row.checkpoint ? 'checkpoint' : 'original',
    };
  }
  if (row.kind === 'recall') {
    const recall = recallOf(row.input ?? '', {
      ...(row.query === undefined ? {} : { query: row.query }),
      ...(row.limitBytes === undefined ? {} : { limitBytes: row.limitBytes }),
    });
    const saved = row.input ?? '';
    return {
      id: row.id,
      kind: row.kind,
      exact: recall.exact,
      truncated: recall.truncated,
      bytes: recall.bytes,
      withinLimit: recall.bytes <= (row.limitBytes ?? 8192),
      isSubstringOfSaved: saved.includes(recall.text),
      textLength: recall.text.length,
    };
  }
  const verdict = admitRuleProposal(row.observations ?? [], {
    ...(row.holdBackRatio === undefined ? {} : { holdBackRatio: row.holdBackRatio }),
    ...(row.minimumSaving === undefined ? {} : { minimumSaving: row.minimumSaving }),
  });
  return {
    id: row.id,
    kind: row.kind,
    admitted: verdict.admitted,
    reason: verdict.reason,
    observations: verdict.observations,
    heldBack: verdict.heldBack,
    trained: verdict.trained,
    saving: verdict.saving,
    heldBackSaving: verdict.heldBackSaving,
  };
}

export function expectFor(corpus: ContextEconomyCorpus): ContextEconomyExpectation {
  return {
    version: corpus.version,
    cases: corpus.cases.map(resultOf),
  };
}

export function differences(
  left: unknown,
  right: unknown,
  path = 'expected',
  found: string[] = [],
): string[] {
  if (found.length >= 8) return found;
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
    if (left !== right) found.push(`${path}: ${JSON.stringify(left)} → ${JSON.stringify(right)}`);
    return found;
  }
  const l = left as Record<string, unknown>;
  const r = right as Record<string, unknown>;
  for (const key of new Set([...Object.keys(l), ...Object.keys(r)])) {
    if (!(key in l)) {
      found.push(`${path}.${key}: absent → ${JSON.stringify(r[key])}`);
      continue;
    }
    if (!(key in r)) {
      found.push(`${path}.${key}: ${JSON.stringify(l[key])} → absent`);
      continue;
    }
    differences(l[key], r[key], `${path}.${key}`, found);
    if (found.length >= 8) return found;
  }
  return found;
}

export function checkConformance(
  corpus: ContextEconomyCorpus,
  expected: ContextEconomyExpectation,
): string[] {
  return differences(expected, expectFor(corpus));
}

/** Which cases prove each invariant: a list without a case would be a claim the corpus does not exercise. */
export const INVARIANT_CASE_IDS: Readonly<Record<number, readonly string[]>> = Object.freeze({
  1: Object.freeze(['node-crash-log', 'unicode-payload']),
  2: Object.freeze(['empty-payload']),
  3: Object.freeze(['grown-by-compressor', 'equal-size', 'below-minimum-saved']),
  4: Object.freeze(['node-crash-log', 'lying-spans', 'invalid-spans']),
  5: Object.freeze(['observe-mode', 'disabled-mode', 'throwing-compressor']),
  6: Object.freeze(['recall-exact', 'recall-window']),
  7: Object.freeze(['checkpoint-smaller', 'checkpoint-not-smaller']),
  8: Object.freeze([
    'rule-admitted',
    'rule-cost-increase',
    'rule-holdback-flat',
    'rule-single-observation',
  ]),
});

function recordOf(
  corpus: ContextEconomyCorpus,
  expected: ContextEconomyExpectation,
): Record<string, unknown> {
  const corpusSha = createHash('sha256').update(readFileSync(CORPUS_PATH)).digest('hex');
  const caseIds = new Set(corpus.cases.map((row) => row.id));
  for (const invariant of CONTEXT_ECONOMY_INVARIANTS) {
    const ids = INVARIANT_CASE_IDS[invariant.id] ?? [];
    if (ids.length === 0) throw new Error(`invariant ${String(invariant.id)} has no case`);
    for (const id of ids) {
      if (!caseIds.has(id))
        throw new Error(`invariant ${String(invariant.id)} names missing case ${id}`);
    }
  }
  const byReason: Record<string, number> = {};
  let originalBytes = 0;
  let projectedBytes = 0;
  for (const row of expected.cases) {
    const reason = typeof row['reason'] === 'string' ? row['reason'] : row['outcome'];
    if (typeof reason === 'string') byReason[reason] = (byReason[reason] ?? 0) + 1;
    if (typeof row['originalBytes'] === 'number') originalBytes += row['originalBytes'];
    if (typeof row['projectedBytes'] === 'number') projectedBytes += row['projectedBytes'];
  }
  const projectRows = expected.cases.filter((row) => row.kind === 'project');
  return {
    version: 1,
    measuredAt: corpus.measuredAt,
    corpus: {
      version: corpus.version,
      cases: corpus.cases.length,
      sha256: corpusSha,
    },
    expected: {
      file: 'conformance/context-economy/expected.v1.json',
      version: expected.version,
    },
    invariants: CONTEXT_ECONOMY_INVARIANTS.map((invariant) => ({
      ...invariant,
      cases: INVARIANT_CASE_IDS[invariant.id] ?? [],
    })),
    summary: {
      cases: expected.cases.length,
      projectCases: projectRows.length,
      projectedCases: projectRows.filter((row) => row['outcome'] === 'projected').length,
      fallbackCases: projectRows.filter((row) => row['outcome'] === 'original').length,
      checkpointCases: expected.cases.filter((row) => row.kind === 'checkpoint').length,
      recallCases: expected.cases.filter((row) => row.kind === 'recall').length,
      ruleCases: expected.cases.filter((row) => row.kind === 'rule-proposal').length,
      originalBytes,
      projectedBytes,
      savedBytes: originalBytes - projectedBytes,
      reasons: Object.fromEntries(Object.entries(byReason).sort(([a], [b]) => a.localeCompare(b))),
    },
    cases: expected.cases,
  };
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function main(): void {
  const corpus = readJson<ContextEconomyCorpus>(CORPUS_PATH);
  const actual = expectFor(corpus);
  const record = recordOf(corpus, actual);
  const write = process.argv.includes('--write');

  if (write) {
    writeFileSync(EXPECTED_PATH, `${JSON.stringify(actual, null, 2)}\n`);
    writeFileSync(RECORD_PATH, `${JSON.stringify(record, null, 2)}\n`);
    console.log(`CONTEXT-ECONOMY wrote ${EXPECTED_PATH} and ${RECORD_PATH}`);
    return;
  }

  const expected = readJson<ContextEconomyExpectation>(EXPECTED_PATH);
  const problems = checkConformance(corpus, expected);
  if (problems.length > 0) {
    console.error('CONTEXT-ECONOMY drifted:');
    for (const problem of problems) console.error(`  ${problem}`);
    console.error(
      'CONTEXT-ECONOMY a drift is a change to a compressor, an invariant or the corpus. If intended, run ' +
        '`pnpm conformance:context-economy -- --write`, review the diff and bump the expectation version.',
    );
    process.exit(1);
  }
  const committedRecord = readJson<Record<string, unknown>>(RECORD_PATH);
  const recordProblems = differences(record, committedRecord, 'record');
  if (recordProblems.length > 0) {
    console.error('CONTEXT-ECONOMY record drifted:');
    for (const problem of recordProblems) console.error(`  ${problem}`);
    process.exit(1);
  }
  const summary = record['summary'] as {
    cases: number;
    projectedCases: number;
    fallbackCases: number;
  };
  console.log(
    `CONTEXT-ECONOMY ok · ${String(corpus.cases.length)} cases · ${String(summary.projectedCases)} projected · ` +
      `${String(summary.fallbackCases)} fallback · ${String(CONTEXT_ECONOMY_INVARIANTS.length)} invariants · ` +
      `v${String(expected.version)}`,
  );
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) main();
