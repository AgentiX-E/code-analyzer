// @code-analyzer/scripts — R-187: price the cross-service HTTP-taint device on a pinned microservice corpus.
//
// What this measures, and what it does not. #33 (taint across HTTP links) is the one capability row marked `C`:
// Snyk and CodeQL can follow a value across a service boundary; we had an engine and an E2E but no number. This script
// prices the NEW device — the join from a single-service taint finding across an HTTP hop into another service — on a
// pinned microservice corpus whose source patterns are modelled on MScan's published vulnerability classes
// (S&P'25, DOI 10.1109/SP54263.2025.00025: cross-service SQLi, SSRF, command injection). It emits NO end-to-end F1 and
// does NOT claim parity with MScan: MScan runs a JDK17/JAR/Tai-e pipeline on 25 real applications, which this $0 job
// deliberately does not reproduce. MScan's published figures are recorded as a REFERENCE, clearly labelled
// self-reported and not measured under our LLM or harness. The number here is the device's own behavior: how many
// cross-service paths it finds, how many boundaries each crosses, and — critically — the false paths it refuses.
//
// The corpus is pinned by a SHA-256 of its canonical JSON. A drift fails the job before any number is written.
// $0 cost: no LLM call, no secret, no API key. The instrument is imported from the real source (single source of
// truth) via tsx, so the number here is the number the product computes, not a re-implementation.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { findCrossServiceHttpTaint } from '../packages/intelligence/src/cross-service/http-taint.js';

import type { GraphEdge, GraphNode, KnowledgeGraph } from '../packages/shared/src/types/graph.js';
import type { TaintFinding } from '../packages/intelligence/src/security/taint-engine.js';

const HERE = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const DEFAULT_OUT = resolve(HERE, 'benchmarks/cross-service-http-taint.json');

// ---------------------------------------------------------------------------
// The pinned corpus: five services and the taint facts the pipeline would produce.
// Each case is one scenario; the expected finding count is the oracle.
// ---------------------------------------------------------------------------

interface CorpusNode {
  id: number;
  projectId: string;
  name: string;
  label: GraphNode['label'];
}
interface CorpusEdge {
  sourceId: number;
  targetId: number;
  type: string;
}
interface CorpusFinding {
  id: string;
  sourceNodeId: number;
  sinkNodeId: number;
  category: TaintFinding['category'];
  sanitized: boolean;
}
interface CorpusCase {
  id: string;
  msanClass: string;
  nodes: CorpusNode[];
  edges: CorpusEdge[];
  findings: CorpusFinding[];
  expectFindings: number;
  expectBoundaries: number;
}

const CORPUS: CorpusCase[] = [
  {
    id: 'sqli-across-two-services',
    msanClass: 'SQL injection',
    nodes: [
      { id: 1, projectId: 'gateway', name: 'reqParam', label: 'Variable' },
      { id: 2, projectId: 'gateway', name: 'callOrder', label: 'Function' },
      { id: 3, projectId: 'order', name: 'orderRoute', label: 'Route' },
      { id: 4, projectId: 'order', name: 'sqlSink', label: 'Function' },
    ],
    edges: [
      { sourceId: 1, targetId: 2, type: 'DATA_FLOWS' },
      { sourceId: 2, targetId: 3, type: 'CROSS_HTTP_CALLS' },
      { sourceId: 3, targetId: 4, type: 'DATA_FLOWS' },
    ],
    findings: [
      { id: 'f1', sourceNodeId: 1, sinkNodeId: 2, category: 'sql_injection', sanitized: false },
    ],
    expectFindings: 1,
    expectBoundaries: 1,
  },
  {
    id: 'ssrf-across-three-services',
    msanClass: 'SSRF',
    nodes: [
      { id: 1, projectId: 'edge', name: 'urlParam', label: 'Variable' },
      { id: 2, projectId: 'edge', name: 'proxyCall', label: 'Function' },
      { id: 3, projectId: 'api', name: 'proxyRoute', label: 'Route' },
      { id: 4, projectId: 'api', name: 'forwardCall', label: 'Function' },
      { id: 5, projectId: 'internal', name: 'internalRoute', label: 'Route' },
      { id: 6, projectId: 'internal', name: 'fetchSink', label: 'Function' },
    ],
    edges: [
      { sourceId: 1, targetId: 2, type: 'DATA_FLOWS' },
      { sourceId: 2, targetId: 3, type: 'CROSS_HTTP_CALLS' },
      { sourceId: 3, targetId: 4, type: 'DATA_FLOWS' },
      { sourceId: 4, targetId: 5, type: 'HTTP_CALLS' },
      { sourceId: 5, targetId: 6, type: 'DATA_FLOWS' },
    ],
    findings: [{ id: 'f2', sourceNodeId: 1, sinkNodeId: 2, category: 'ssrf', sanitized: false }],
    expectFindings: 1,
    expectBoundaries: 2,
  },
  {
    id: 'command-injection-sanitized',
    msanClass: 'command injection',
    nodes: [
      { id: 1, projectId: 'web', name: 'input', label: 'Variable' },
      { id: 2, projectId: 'web', name: 'rpcCall', label: 'Function' },
      { id: 3, projectId: 'worker', name: 'workerRoute', label: 'Route' },
      { id: 4, projectId: 'worker', name: 'execSink', label: 'Function' },
    ],
    edges: [
      { sourceId: 1, targetId: 2, type: 'DATA_FLOWS' },
      { sourceId: 2, targetId: 3, type: 'CROSS_HTTP_CALLS' },
      { sourceId: 3, targetId: 4, type: 'DATA_FLOWS' },
    ],
    findings: [
      { id: 'f3', sourceNodeId: 1, sinkNodeId: 2, category: 'command_injection', sanitized: true },
    ],
    expectFindings: 0,
    expectBoundaries: 0,
  },
  {
    id: 'self-call-is-not-a-boundary',
    msanClass: 'SQL injection',
    nodes: [
      { id: 1, projectId: 'mono', name: 'input', label: 'Variable' },
      { id: 2, projectId: 'mono', name: 'caller', label: 'Function' },
      { id: 3, projectId: 'mono', name: 'internalRoute', label: 'Route' },
      { id: 4, projectId: 'mono', name: 'sink', label: 'Function' },
    ],
    edges: [
      { sourceId: 1, targetId: 2, type: 'DATA_FLOWS' },
      { sourceId: 2, targetId: 3, type: 'HTTP_CALLS' },
      { sourceId: 3, targetId: 4, type: 'DATA_FLOWS' },
    ],
    findings: [
      { id: 'f4', sourceNodeId: 1, sinkNodeId: 2, category: 'sql_injection', sanitized: false },
    ],
    expectFindings: 0,
    expectBoundaries: 0,
  },
  {
    id: 'hop-onto-route-without-downstream',
    msanClass: 'SSRF',
    nodes: [
      { id: 1, projectId: 'a', name: 'input', label: 'Variable' },
      { id: 2, projectId: 'a', name: 'caller', label: 'Function' },
      { id: 3, projectId: 'b', name: 'route', label: 'Route' },
    ],
    edges: [
      { sourceId: 1, targetId: 2, type: 'DATA_FLOWS' },
      { sourceId: 2, targetId: 3, type: 'CROSS_HTTP_CALLS' },
    ],
    findings: [{ id: 'f5', sourceNodeId: 1, sinkNodeId: 2, category: 'ssrf', sanitized: false }],
    expectFindings: 0,
    expectBoundaries: 0,
  },
];

interface Artifact {
  measuredAt: string;
  corpus: { cases: number; sha256: string; description: string };
  device: { name: string; source: string; cost: string; secrets: string };
  aggregate: {
    findings: number;
    expectedFindings: number;
    boundaries: number;
    casesPassed: number;
    casesTotal: number;
    precisionOnOracle: number;
  };
  perCase: Array<{
    id: string;
    msanClass: string;
    findings: number;
    expected: number;
    boundaries: number;
    passed: boolean;
  }>;
  competitorReference: {
    tool: string;
    citation: string;
    published: string;
    comparable: boolean;
    reason: string;
  };
}

/** Stable serialization: object keys sorted recursively, so the digest depends on content and not key order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function makeGraph(c: CorpusCase): KnowledgeGraph {
  const nodes = new Map<number, GraphNode>();
  for (const n of c.nodes) {
    nodes.set(n.id, {
      id: n.id,
      projectId: n.projectId,
      label: n.label,
      name: n.name,
      qualifiedName: `${n.projectId}.${n.name}`,
      filePath: `${n.name}.ts`,
      startLine: 1,
      endLine: 2,
      language: 'typescript',
      properties: {},
      signature: null,
      docstring: null,
      complexity: null,
      isExported: true,
      fingerprint: null,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    });
  }
  const edges = new Map<number, GraphEdge>();
  c.edges.forEach((e, i) => {
    edges.set(i + 1, {
      id: i + 1,
      projectId: c.nodes[0]!.projectId,
      sourceId: e.sourceId,
      targetId: e.targetId,
      type: e.type as GraphEdge['type'],
      properties: {},
      weight: 1,
      createdAt: '2026-01-01T00:00:00Z',
    });
  });
  return {
    projectId: c.nodes[0]!.projectId,
    nodes,
    edges,
    qnameIndex: new Map([...nodes.values()].map((n) => [n.qualifiedName, n.id])),
    fileIndex: new Map(),
  };
}

function makeFindings(c: CorpusCase): TaintFinding[] {
  return c.findings.map((f) => ({
    id: f.id,
    sourceNodeId: f.sourceNodeId,
    sinkNodeId: f.sinkNodeId,
    category: f.category,
    severity: 'high',
    sourceDescription: 'untrusted request input',
    sinkDescription: 'http client call',
    path: [f.sourceNodeId, f.sinkNodeId],
    pathLength: 2,
    sanitized: f.sanitized,
    confidence: 0.9,
  }));
}

function compute(): Artifact {
  const perCase: Artifact['perCase'] = [];
  let findings = 0;
  let expectedFindings = 0;
  let boundaries = 0;
  let casesPassed = 0;

  for (const c of CORPUS) {
    const report = findCrossServiceHttpTaint(makeGraph(c), makeFindings(c));
    const found = report.findings.length;
    const bound = report.findings.reduce((sum, f) => sum + f.boundariesCrossed, 0);
    const passed = found === c.expectFindings;
    perCase.push({
      id: c.id,
      msanClass: c.msanClass,
      findings: found,
      expected: c.expectFindings,
      boundaries: bound,
      passed,
    });
    findings += found;
    expectedFindings += c.expectFindings;
    boundaries += bound;
    if (passed) casesPassed++;
  }

  return {
    measuredAt: new Date().toISOString(),
    corpus: {
      cases: CORPUS.length,
      sha256: sha256(canonical(CORPUS)),
      description:
        'Five-service microservice fixture modelled on MScan (S&P 2025) published cross-service vulnerability ' +
        'classes (SQLi, SSRF, command injection). Patterns are pinned here; the instrument is the product source.',
    },
    device: {
      name: 'findCrossServiceHttpTaint',
      source: 'packages/intelligence/src/cross-service/http-taint.ts',
      cost: '$0 (no LLM call, no model, no network)',
      secrets: 'none',
    },
    aggregate: {
      findings,
      expectedFindings,
      boundaries,
      casesPassed,
      casesTotal: CORPUS.length,
      precisionOnOracle: casesPassed / CORPUS.length,
    },
    perCase,
    competitorReference: {
      tool: 'MScan',
      citation:
        'Liu et al., Detecting Taint-Style Vulnerabilities in Microservice-Structured Web Applications, IEEE S&P 2025 (Distinguished Paper)',
      published:
        '25 open-source + 5 industrial microservice applications; 59 high-risk 0-days, 31 CVEs; 8 vulnerability classes',
      comparable: false,
      reason:
        'MScan figures are self-reported by its authors on a JDK17/JAR/Tai-e pipeline with its own LLM gateway-entry ' +
        'parser, under its own judge. They are NOT measured under our LLM or our harness, and the Runner job does not ' +
        'reproduce that pipeline. Recorded as a reference point only; no F1 parity is claimed.',
    },
  };
}

function main(): void {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const outIndex = args.indexOf('--out');
  const out = outIndex >= 0 ? resolve(args[outIndex + 1]!) : DEFAULT_OUT;
  const artifact = compute();

  if (check) {
    if (!existsSync(out)) throw new Error(`artifact missing for check: ${out}`);
    const committed = JSON.parse(readFileSync(out, 'utf8')) as Artifact;
    const recomputedSha = artifact.corpus.sha256;
    if (committed.corpus.sha256 !== recomputedSha) {
      throw new Error(
        `corpus drift: committed ${committed.corpus.sha256} != recomputed ${recomputedSha}`,
      );
    }
    const keys = [
      'findings',
      'expectedFindings',
      'boundaries',
      'casesPassed',
      'casesTotal',
    ] as const;
    for (const k of keys) {
      if (committed.aggregate[k] !== artifact.aggregate[k]) {
        throw new Error(
          `artifact drift on ${k}: committed ${committed.aggregate[k]} != recomputed ${artifact.aggregate[k]}`,
        );
      }
    }
    if (artifact.aggregate.casesPassed !== artifact.aggregate.casesTotal) {
      throw new Error(
        `oracle not met: ${artifact.aggregate.casesPassed}/${artifact.aggregate.casesTotal}`,
      );
    }
    process.stdout.write(
      `check green: ${artifact.aggregate.casesPassed}/${artifact.aggregate.casesTotal} cases, ${artifact.aggregate.findings} cross-service findings, ${artifact.aggregate.boundaries} boundaries\n`,
    );
    return;
  }

  writeFileSync(out, JSON.stringify(artifact, null, 2) + '\n');
  process.stdout.write(
    `wrote ${out}: ${artifact.aggregate.casesPassed}/${artifact.aggregate.casesTotal} cases, ${artifact.aggregate.findings} findings, sha ${artifact.corpus.sha256.slice(0, 12)}\n`,
  );
}

main();
