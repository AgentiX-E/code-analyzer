// A taint that crosses an HTTP boundary is the composition the competitive matrix records as competitor-only (#33).
//
// The single-service taint engine finds source -> sink inside one project. The cross-service linker builds
// `CROSS_HTTP_CALLS` / `HTTP_CALLS` edges between a caller in one project and a route in another. What was missing is
// the join: a value that is tainted at a client call in service A and reaches a sink in service B is a real, reportable
// cross-service vulnerability, and neither half alone says so. This is the device MScan (S&P'25) builds on a service
// dependency graph; here it is a pure function over the graph the product already produces.
//
// These cases were written before the implementation and seen red.

import { EDGE_CALLS, EDGE_DATA_FLOWS } from '@code-analyzer/shared';
import { describe, expect, it } from 'vitest';

import { findCrossServiceHttpTaint } from '../cross-service/http-taint.js';

import type { TaintFinding } from '../security/taint-engine.js';
import type { GraphEdge, GraphNode, KnowledgeGraph } from '@code-analyzer/shared';

const HTTP_CALLS = 'HTTP_CALLS';
const CROSS_HTTP_CALLS = 'CROSS_HTTP_CALLS';

function node(
  id: number,
  projectId: string,
  name: string,
  label: GraphNode['label'] = 'Function',
): GraphNode {
  return {
    id,
    projectId,
    label,
    name,
    qualifiedName: `${projectId}.${name}`,
    filePath: `${name}.ts`,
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
  };
}

function edge(
  id: number,
  sourceId: number,
  targetId: number,
  type: string,
  projectId = 'A',
): GraphEdge {
  return {
    id,
    projectId,
    sourceId,
    targetId,
    type: type as GraphEdge['type'],
    properties: {},
    weight: 1,
    createdAt: '2026-01-01T00:00:00Z',
  };
}

function graph(nodes: GraphNode[], edges: GraphEdge[]): KnowledgeGraph {
  return {
    projectId: 'A',
    nodes: new Map(nodes.map((n) => [n.id, n])),
    edges: new Map(edges.map((e) => [e.id, e])),
    qnameIndex: new Map(nodes.map((n) => [n.qualifiedName, n.id])),
    fileIndex: new Map(),
  };
}

function finding(overrides: Partial<TaintFinding> = {}): TaintFinding {
  return {
    id: 'f1',
    sourceNodeId: 1,
    sinkNodeId: 2,
    category: 'sql_injection',
    severity: 'high',
    sourceDescription: 'untrusted request param',
    sinkDescription: 'http client call',
    path: [1, 2],
    pathLength: 2,
    sanitized: false,
    confidence: 0.9,
    ...overrides,
  };
}

describe('findCrossServiceHttpTaint', () => {
  it('reports a taint that enters service A, crosses an HTTP edge, and reaches a sink in service B', () => {
    // A: source(1) -> client call(2). HTTP edge client(2) -> route(3) in B. In B: route(3) -> sink(4).
    const g = graph(
      [
        node(1, 'A', 'reqParam'),
        node(2, 'A', 'callOrderService'),
        node(3, 'B', 'orderRoute', 'Route'),
        node(4, 'B', 'dbQuery'),
      ],
      [
        edge(1, 1, 2, EDGE_DATA_FLOWS, 'A'),
        edge(2, 2, 3, CROSS_HTTP_CALLS, 'A'),
        edge(3, 3, 4, EDGE_DATA_FLOWS, 'B'),
      ],
    );
    const report = findCrossServiceHttpTaint(g, [finding()]);

    expect(report.crossServiceEdgeCount).toBe(1);
    expect(report.findings).toHaveLength(1);
    const f = report.findings[0]!;
    expect(f.originRepo).toBe('A');
    expect(f.targetRepo).toBe('B');
    expect(f.boundariesCrossed).toBe(1);
    expect(f.path.map((h) => h.nodeId)).toEqual([1, 2, 3, 4]);
    expect(f.path.map((h) => h.repoId)).toEqual(['A', 'A', 'B', 'B']);
    expect(f.sinkDescription).toContain('orderRoute');
  });

  it('follows two HTTP hops and counts both boundaries', () => {
    const g = graph(
      [
        node(1, 'A', 'reqParam'),
        node(2, 'A', 'callB'),
        node(3, 'B', 'bRoute', 'Route'),
        node(4, 'B', 'callC'),
        node(5, 'C', 'cRoute', 'Route'),
        node(6, 'C', 'sink'),
      ],
      [
        edge(1, 1, 2, EDGE_DATA_FLOWS, 'A'),
        edge(2, 2, 3, CROSS_HTTP_CALLS, 'A'),
        edge(3, 3, 4, EDGE_DATA_FLOWS, 'B'),
        edge(4, 4, 5, HTTP_CALLS, 'B'),
        edge(5, 5, 6, EDGE_DATA_FLOWS, 'C'),
      ],
    );
    const report = findCrossServiceHttpTaint(g, [finding()]);

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]!.boundariesCrossed).toBe(2);
    expect(report.findings[0]!.targetRepo).toBe('C');
  });

  it('reports nothing when the taint sink is not at an HTTP call site', () => {
    const g = graph(
      [node(1, 'A', 'reqParam'), node(2, 'A', 'localSink'), node(3, 'B', 'route', 'Route')],
      [edge(1, 1, 2, EDGE_DATA_FLOWS, 'A'), edge(2, 2, 3, CROSS_HTTP_CALLS, 'A')],
    );
    const report = findCrossServiceHttpTaint(g, [finding({ sinkNodeId: 2 })]);

    // The sink is node 2, which is the caller itself, not a sink reached in B. We look for a sink *after* a hop.
    expect(report.crossServiceEdgeCount).toBe(1);
    expect(report.findings).toHaveLength(0);
  });

  it('is vacuous and reports the prerequisite when the graph has no HTTP edges', () => {
    const g = graph(
      [node(1, 'A', 'reqParam'), node(2, 'A', 'sink')],
      [edge(1, 1, 2, EDGE_DATA_FLOWS, 'A')],
    );
    const report = findCrossServiceHttpTaint(g, [finding()]);

    expect(report.crossServiceEdgeCount).toBe(0);
    expect(report.findings).toHaveLength(0);
    expect(report.reposCovered).toEqual(['A']);
  });

  it('does not cross an HTTP edge whose target is in the same project (self-call is not a boundary)', () => {
    const g = graph(
      [
        node(1, 'A', 'reqParam'),
        node(2, 'A', 'caller'),
        node(3, 'A', 'route', 'Route'),
        node(4, 'A', 'sink'),
      ],
      [
        edge(1, 1, 2, EDGE_DATA_FLOWS, 'A'),
        edge(2, 2, 3, CROSS_HTTP_CALLS, 'A'),
        edge(3, 3, 4, EDGE_DATA_FLOWS, 'A'),
      ],
    );
    const report = findCrossServiceHttpTaint(g, [finding()]);

    expect(report.findings).toHaveLength(0);
  });

  it('does not loop forever on a cyclic graph and does not emit a duplicate path', () => {
    const g = graph(
      [
        node(1, 'A', 'reqParam'),
        node(2, 'A', 'caller'),
        node(3, 'B', 'route', 'Route'),
        node(4, 'B', 'sink'),
      ],
      [
        edge(1, 1, 2, EDGE_DATA_FLOWS, 'A'),
        edge(2, 2, 3, CROSS_HTTP_CALLS, 'A'),
        edge(3, 3, 4, EDGE_DATA_FLOWS, 'B'),
        edge(4, 4, 3, EDGE_CALLS, 'B'), // cycle back to the route
      ],
    );
    const report = findCrossServiceHttpTaint(g, [finding()]);

    expect(report.findings).toHaveLength(1);
  });

  it('keeps only taint findings that are not sanitized', () => {
    const g = graph(
      [
        node(1, 'A', 'reqParam'),
        node(2, 'A', 'caller'),
        node(3, 'B', 'route', 'Route'),
        node(4, 'B', 'sink'),
      ],
      [
        edge(1, 1, 2, EDGE_DATA_FLOWS, 'A'),
        edge(2, 2, 3, CROSS_HTTP_CALLS, 'A'),
        edge(3, 3, 4, EDGE_DATA_FLOWS, 'B'),
      ],
    );
    const report = findCrossServiceHttpTaint(g, [finding({ sanitized: true })]);

    expect(report.findings).toHaveLength(0);
  });

  it('reports the categories and severities it carries from the source finding', () => {
    const g = graph(
      [
        node(1, 'A', 'reqParam'),
        node(2, 'A', 'caller'),
        node(3, 'B', 'route', 'Route'),
        node(4, 'B', 'sink'),
      ],
      [
        edge(1, 1, 2, EDGE_DATA_FLOWS, 'A'),
        edge(2, 2, 3, CROSS_HTTP_CALLS, 'A'),
        edge(3, 3, 4, EDGE_DATA_FLOWS, 'B'),
      ],
    );
    const report = findCrossServiceHttpTaint(g, [
      finding({ id: 'x', category: 'command_injection', severity: 'critical', cweId: 'CWE-78' }),
    ]);

    expect(report.findings[0]).toMatchObject({
      category: 'command_injection',
      severity: 'critical',
      cweId: 'CWE-78',
    });
  });

  it('lists every repository the graph covers, so an empty result is not mistaken for a clean one', () => {
    const g = graph([node(1, 'A', 'a'), node(2, 'B', 'b'), node(3, 'C', 'c')], []);
    const report = findCrossServiceHttpTaint(g, []);

    expect(report.reposCovered).toEqual(['A', 'B', 'C']);
  });

  it('tolerates edges that point to nodes which are not in the graph', () => {
    const g = graph(
      [node(1, 'A', 'reqParam'), node(2, 'A', 'caller'), node(3, 'B', 'route', 'Route')],
      [
        edge(1, 1, 2, EDGE_DATA_FLOWS, 'A'),
        edge(2, 2, 3, CROSS_HTTP_CALLS, 'A'),
        edge(3, 3, 999, EDGE_DATA_FLOWS, 'B'),
      ],
    );
    const report = findCrossServiceHttpTaint(g, [finding()]);

    expect(() => report).not.toThrow();
    expect(report.findings).toHaveLength(0);
  });

  it('skips a finding whose source node is not in the graph', () => {
    const g = graph(
      [node(2, 'A', 'caller'), node(3, 'B', 'route', 'Route'), node(4, 'B', 'sink')],
      [edge(2, 2, 3, CROSS_HTTP_CALLS, 'A'), edge(3, 3, 4, EDGE_DATA_FLOWS, 'B')],
    );
    const report = findCrossServiceHttpTaint(g, [finding({ sourceNodeId: 999 })]);

    expect(report.findings).toHaveLength(0);
  });

  it('carries a null filePath as an empty string instead of throwing', () => {
    const withNull = node(4, 'B', 'sink');
    withNull.filePath = null;
    const g = graph(
      [node(1, 'A', 'reqParam'), node(2, 'A', 'caller'), node(3, 'B', 'route', 'Route'), withNull],
      [
        edge(1, 1, 2, EDGE_DATA_FLOWS, 'A'),
        edge(2, 2, 3, CROSS_HTTP_CALLS, 'A'),
        edge(3, 3, 4, EDGE_DATA_FLOWS, 'B'),
      ],
    );
    const report = findCrossServiceHttpTaint(g, [finding()]);

    expect(report.findings[0]!.path[3]!.filePath).toBe('');
  });

  it('refuses to cross back into a repository the path already visited', () => {
    // A -> B -> (back to A). The second crossing targets a repo already in the path, so it is not a new boundary.
    const g = graph(
      [
        node(1, 'A', 'reqParam'),
        node(2, 'A', 'caller'),
        node(3, 'B', 'route', 'Route'),
        node(4, 'B', 'callBackToA'),
        node(5, 'A', 'aRoute', 'Route'),
        node(6, 'A', 'sink'),
      ],
      [
        edge(1, 1, 2, EDGE_DATA_FLOWS, 'A'),
        edge(2, 2, 3, CROSS_HTTP_CALLS, 'A'),
        edge(3, 3, 4, EDGE_DATA_FLOWS, 'B'),
        edge(4, 4, 5, CROSS_HTTP_CALLS, 'B'),
        edge(5, 5, 6, EDGE_DATA_FLOWS, 'A'),
      ],
    );
    const report = findCrossServiceHttpTaint(g, [finding()]);

    // The only reportable path is the first hop into B; crossing back to A is cut, so no 2-boundary path exists.
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]!.boundariesCrossed).toBe(1);
    expect(report.findings[0]!.targetRepo).toBe('B');
  });

  it('keeps the longest path when two paths cross the same number of boundaries', () => {
    // From the client call, two HTTP edges reach B; one route has a longer downstream chain than the other.
    const g = graph(
      [
        node(1, 'A', 'reqParam'),
        node(2, 'A', 'caller'),
        node(3, 'B', 'shortRoute', 'Route'),
        node(4, 'B', 'shortSink'),
        node(5, 'B', 'longRoute', 'Route'),
        node(6, 'B', 'mid'),
        node(7, 'B', 'longSink'),
      ],
      [
        edge(1, 1, 2, EDGE_DATA_FLOWS, 'A'),
        edge(2, 2, 3, CROSS_HTTP_CALLS, 'A'),
        edge(3, 3, 4, EDGE_DATA_FLOWS, 'B'),
        edge(4, 2, 5, CROSS_HTTP_CALLS, 'A'),
        edge(5, 5, 6, EDGE_DATA_FLOWS, 'B'),
        edge(6, 6, 7, EDGE_DATA_FLOWS, 'B'),
      ],
    );
    const report = findCrossServiceHttpTaint(g, [finding()]);

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]!.boundariesCrossed).toBe(1);
    expect(report.findings[0]!.path.map((h) => h.nodeId)).toEqual([1, 2, 5, 6, 7]);
  });
});
