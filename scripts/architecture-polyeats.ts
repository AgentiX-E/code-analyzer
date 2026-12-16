// @code-analyzer — PolyEats service-level architecture recovery measurement
//
// **The story.** PolyEats is a public polyglot (Go/Java/Python) microservice benchmark with an officially released
// ground-truth dependency graph and a grader maintained by the benchmark authors. This script stages the pinned
// snapshot and dataset, recovers a service graph with the deterministic deployment-manifest + source-literal
// recovery, and scores it with the benchmark's own `grading/grader/grader.py` (default protocol: datastores and
// async-derived pairs excluded). The official naive baseline is run through the same harness for a like-for-like
// comparison. The resulting record is committed and `--check` recomputes it so any regression fails.
//
// **Usage**
//
//     pnpm arch:polyeats           # check the committed record
//     pnpm arch:polyeats --write   # regenerate it deliberately and review the diff

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  recoverServiceGraph,
  type ServiceGraphMarkerKind,
  type ServiceGraphRecovery,
} from '../packages/intelligence/src/architecture/service-graph-recovery.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const RECORD = resolve(ROOT, 'benchmarks/architecture-polyeats.json');
const CACHE = resolve(ROOT, '.cache/polyeats-0.5.4');

const REPO = 'Graph3x/PolyEats';
const COMMIT = '42cf244568e6b147fa54456238dd0380dc120eae';
const SNAPSHOT_SHA256 = '2311471c5d32bad7fd1a58ae49feaa34d797b7a74518da7b1df0807866f8a635';
const DATASET_VERSION = '0.5.4';
const DATASET_SHA256 = '59f3ca418931848240dc639927b4b2e05fb5ac2ab1ce71714a1393ba4abed51f';
const DATASET_ASSET_ID = 875496239;
const SNAPSHOT_URL = `https://api.github.com/repos/${REPO}/tarball/${COMMIT}`;
const DATASET_URL = `https://api.github.com/repos/${REPO}/releases/assets/${String(DATASET_ASSET_ID)}`;

interface DatasetNode {
  readonly id: string;
  readonly kind: string;
}
interface DatasetEdge {
  readonly caller: string;
  readonly callee: string;
  readonly type: string;
}
interface Dataset {
  readonly schema_version: string;
  readonly dataset_version: string;
  readonly license: string;
  readonly source: { readonly repo: string; readonly commit: string };
  readonly nodes: readonly DatasetNode[];
  readonly edges: readonly DatasetEdge[];
}
interface Submission {
  readonly nodes: readonly string[];
  readonly edges: readonly { readonly caller: string; readonly callee: string }[];
}
interface GraderResult {
  readonly version: string;
  readonly correct: number;
  readonly missing: number;
  readonly additional: number;
}
export interface ScoreReading {
  readonly correct: number;
  readonly missing: number;
  readonly additional: number;
  readonly goldPairs: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}
export interface PolyEatsRecord {
  readonly version: number;
  readonly measuredAt: string;
  readonly kind: string;
  readonly corpus: {
    readonly repo: string;
    readonly commit: string;
    readonly snapshotSha256: string;
    readonly datasetVersion: string;
    readonly datasetSha256: string;
    readonly license: string;
    readonly services: number;
    readonly gradingProtocol: string;
  };
  readonly recovery: {
    readonly services: number;
    readonly edges: number;
    readonly bindings: number;
    readonly markers: Record<ServiceGraphMarkerKind, number>;
    readonly deterministic: boolean;
  };
  readonly score: ScoreReading;
  readonly baseline: ScoreReading;
  readonly officialGrader: {
    readonly submission: GraderResult;
    readonly baseline: GraderResult;
    readonly matchesTsScore: boolean;
  };
  readonly comparison: {
    readonly correctGain: number;
    readonly precisionDelta: number;
    readonly recallDelta: number;
    readonly f1Delta: number;
  };
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function download(
  url: string,
  destination: string,
  expectedSha: string,
  accept: string,
): Promise<void> {
  if (existsSync(destination) && sha256(readFileSync(destination)) === expectedSha) return;
  mkdirSync(dirname(destination), { recursive: true });
  const headers: Record<string, string> = {
    Accept: accept,
    'User-Agent': 'code-analyzer-architecture-polyeats',
  };
  const token = process.env['GITHUB_TOKEN'] ?? process.env['GH_TOKEN'];
  if (token) headers['Authorization'] = `Bearer ${token}`;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers,
        redirect: 'follow',
        signal: AbortSignal.timeout(120_000),
      });
      if (!response.ok) throw new Error(`HTTP ${String(response.status)} for ${url}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      const digest = sha256(bytes);
      if (digest !== expectedSha) {
        throw new Error(`sha256 mismatch for ${url}: expected ${expectedSha}, got ${digest}`);
      }
      writeFileSync(destination, bytes);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`failed to download ${url}: ${String(lastError)}`);
}

async function stageSnapshot(): Promise<string> {
  const tarball = join(CACHE, 'snapshot.tgz');
  const snapshot = join(CACHE, 'snapshot');
  await download(SNAPSHOT_URL, tarball, SNAPSHOT_SHA256, 'application/vnd.github+json');
  if (!existsSync(join(snapshot, 'services'))) {
    rmSync(snapshot, { recursive: true, force: true });
    mkdirSync(snapshot, { recursive: true });
    execFileSync('tar', ['-xzf', tarball, '-C', snapshot, '--strip-components=1']);
  }
  return snapshot;
}

async function stageDataset(): Promise<string> {
  const dataset = join(CACHE, 'connections.json');
  await download(DATASET_URL, dataset, DATASET_SHA256, 'application/octet-stream');
  return dataset;
}

function markerCounts(recovery: ServiceGraphRecovery): Record<ServiceGraphMarkerKind, number> {
  const counts: Record<ServiceGraphMarkerKind, number> = {
    'manifest-env': 0,
    'literal-url': 0,
    'literal-host-port': 0,
  };
  for (const edge of recovery.edges) {
    for (const marker of edge.markers) counts[marker.kind] += 1;
  }
  return counts;
}

function submissionOf(recovery: ServiceGraphRecovery): Submission {
  return {
    nodes: recovery.services,
    edges: recovery.edges.map((edge) => ({ caller: edge.caller, callee: edge.callee })),
  };
}

/** Mirror of the benchmark's default grader protocol (`grader.py` without `--dbs` or `--async`). */
export function scoreSubmission(truth: Dataset, submission: Submission): ScoreReading {
  const hidden = new Set(
    truth.nodes
      .filter((node) => node.kind === 'destination' || node.kind === 'broker')
      .map((node) => node.id),
  );
  const baseEdges = truth.edges
    .filter((edge) => edge.type !== 'async')
    .filter((edge) => edge.type !== 'query');
  const derived = new Set(
    baseEdges
      .filter((edge) => edge.type === 'async-derived')
      .map((edge) => `${edge.caller}\u0000${edge.callee}`),
  );
  const workEdges = baseEdges.filter((edge) => edge.type !== 'async-derived');
  const plainPairs = new Set(workEdges.map((edge) => `${edge.caller}\u0000${edge.callee}`));
  const ignored = new Set([...derived].filter((pair) => !plainPairs.has(pair)));
  const truthPairs = new Set(workEdges.map((edge) => `${edge.caller}\u0000${edge.callee}`));
  const submitted = new Set(
    submission.edges
      .filter((edge) => !hidden.has(edge.caller) && !hidden.has(edge.callee))
      .filter((edge) => !edge.callee.startsWith('db:'))
      .filter((edge) => !ignored.has(`${edge.caller}\u0000${edge.callee}`))
      .map((edge) => `${edge.caller}\u0000${edge.callee}`),
  );
  let correct = 0;
  for (const pair of submitted) if (truthPairs.has(pair)) correct += 1;
  const additional = submitted.size - correct;
  const missing = truthPairs.size - correct;
  const precision = submitted.size === 0 ? 1 : correct / submitted.size;
  const recall = truthPairs.size === 0 ? 1 : correct / truthPairs.size;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return {
    correct,
    missing,
    additional,
    goldPairs: truthPairs.size,
    precision: Math.round(precision * 1_000_000) / 1_000_000,
    recall: Math.round(recall * 1_000_000) / 1_000_000,
    f1: Math.round(f1 * 1_000_000) / 1_000_000,
  };
}

function runOfficialGrader(
  snapshot: string,
  dataset: string,
  submission: Submission,
  label: string,
): GraderResult {
  const submissionFile = join(CACHE, `${label}-submission.json`);
  writeFileSync(submissionFile, `${JSON.stringify(submission, null, 2)}\n`, 'utf8');
  const stdout = execFileSync(
    'python3',
    ['grading/grader/grader.py', submissionFile, '--ground-truth', dataset],
    { cwd: snapshot, encoding: 'utf8' },
  );
  return JSON.parse(stdout) as GraderResult;
}

function runOfficialBaseline(
  snapshot: string,
  dataset: string,
): { submission: Submission; result: GraderResult } {
  const output = join(CACHE, 'baseline-submission.json');
  execFileSync('python3', ['grading/baselines/baseline.py', 'services', '--output', output], {
    cwd: snapshot,
    encoding: 'utf8',
  });
  const submission = JSON.parse(readFileSync(output, 'utf8')) as Submission;
  const stdout = execFileSync(
    'python3',
    ['grading/grader/grader.py', output, '--ground-truth', dataset],
    { cwd: snapshot, encoding: 'utf8' },
  );
  return { submission, result: JSON.parse(stdout) as GraderResult };
}

interface LocalOverrides {
  snapshot: string;
  dataset: string;
}

function parseOverrides(argv: readonly string[]): LocalOverrides | null {
  const sourceIndex = argv.indexOf('--snapshot');
  const datasetIndex = argv.indexOf('--dataset');
  if (sourceIndex === -1 && datasetIndex === -1) return null;
  if (sourceIndex === -1 || datasetIndex === -1) {
    throw new Error('--snapshot and --dataset must be supplied together');
  }
  return {
    snapshot: resolve(argv[sourceIndex + 1] as string),
    dataset: resolve(argv[datasetIndex + 1] as string),
  };
}

async function measure(overrides: LocalOverrides | null): Promise<PolyEatsRecord> {
  mkdirSync(CACHE, { recursive: true });
  const snapshot = overrides?.snapshot ?? (await stageSnapshot());
  const datasetPath = overrides?.dataset ?? (await stageDataset());
  const dataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as Dataset;
  if (dataset.dataset_version !== DATASET_VERSION || dataset.source.commit !== COMMIT) {
    throw new Error(
      `PolyEats dataset identity mismatch: version ${dataset.dataset_version}, commit ${dataset.source.commit}`,
    );
  }
  const servicesRoot = join(snapshot, 'services');
  const services = readdirSync(servicesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right));
  const roots = new Map(services.map((name) => [name, join(servicesRoot, name)] as const));
  const first = recoverServiceGraph({
    serviceRoots: roots,
    manifests: [join(snapshot, 'docker-compose.yml')],
  });
  const second = recoverServiceGraph({
    serviceRoots: roots,
    manifests: [join(snapshot, 'docker-compose.yml')],
  });
  const deterministic = JSON.stringify(first) === JSON.stringify(second);
  const score = scoreSubmission(dataset, submissionOf(first));
  const official = runOfficialGrader(snapshot, datasetPath, submissionOf(first), 'ours');
  const baselineRun = runOfficialBaseline(snapshot, datasetPath);
  const baseline = scoreSubmission(dataset, baselineRun.submission);
  const matchesTsScore =
    official.correct === score.correct &&
    official.missing === score.missing &&
    official.additional === score.additional &&
    baselineRun.result.correct === baseline.correct &&
    baselineRun.result.missing === baseline.missing &&
    baselineRun.result.additional === baseline.additional;
  if (!matchesTsScore) {
    throw new Error(
      `TypeScript scorer disagrees with the official grader: ours=${JSON.stringify(official)} vs ${JSON.stringify(score)}`,
    );
  }
  if (first.services.length !== services.length) throw new Error('service count mismatch');
  return {
    version: 1,
    measuredAt: '2026-12-16',
    kind: 'polyeats-service-graph',
    corpus: {
      repo: REPO,
      commit: COMMIT,
      snapshotSha256: SNAPSHOT_SHA256,
      datasetVersion: DATASET_VERSION,
      datasetSha256: DATASET_SHA256,
      license: dataset.license,
      services: services.length,
      gradingProtocol: 'default grader.py (no --dbs, no --async)',
    },
    recovery: {
      services: first.services.length,
      edges: first.edges.length,
      bindings: first.bindings.length,
      markers: markerCounts(first),
      deterministic,
    },
    score,
    baseline,
    officialGrader: {
      submission: official,
      baseline: baselineRun.result,
      matchesTsScore,
    },
    comparison: {
      correctGain: score.correct - baseline.correct,
      precisionDelta: Math.round((score.precision - baseline.precision) * 1_000_000) / 1_000_000,
      recallDelta: Math.round((score.recall - baseline.recall) * 1_000_000) / 1_000_000,
      f1Delta: Math.round((score.f1 - baseline.f1) * 1_000_000) / 1_000_000,
    },
  };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const write = argv.includes('--write');
  const record = await measure(parseOverrides(argv));
  const serialized = `${JSON.stringify(record, null, 2)}\n`;
  if (write) {
    writeFileSync(RECORD, serialized, 'utf8');
    process.stdout.write(`Wrote ${RECORD}\n`);
  } else {
    const committed = readFileSync(RECORD, 'utf8');
    if (committed !== serialized) {
      process.stderr.write(
        'PolyEats architecture record drifted from the recomputed measurement\n',
      );
      process.exit(1);
    }
  }
  process.stdout.write(
    `ARCHITECTURE-POLYEATS services=${String(record.recovery.services)} edges=${String(record.recovery.edges)} ` +
      `correct=${String(record.score.correct)}/${String(record.score.goldPairs)} ` +
      `additional=${String(record.score.additional)} P=${String(record.score.precision)} ` +
      `R=${String(record.score.recall)} F1=${String(record.score.f1)} ` +
      `baselineF1=${String(record.baseline.f1)} F1delta=${String(record.comparison.f1Delta)} ` +
      `officialGrader=${String(record.officialGrader.matchesTsScore)}\n`,
  );
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
