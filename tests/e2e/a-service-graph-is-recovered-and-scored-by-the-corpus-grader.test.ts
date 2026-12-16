// The user story: I maintain a polyglot microservice workspace with a compose manifest and want the service
// dependency graph recovered from deployment bindings and source literals, then priced under the same default
// grader protocol the PolyEats benchmark uses. This drives `recoverServiceGraph` over a real three-service
// on-disk workspace (Go, Java, Python) and `scoreSubmission` over a dataset shaped like the benchmark's own
// connections.json: hidden datastore/broker nodes, query/async excluded, derived-only pairs ignored and `db:`
// submission edges stripped. Two recoveries are byte-identical, every edge carries its file/line marker, and
// the grader reading separates a real false positive from a protocol-excluded edge.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { recoverServiceGraph, summarizeServiceGraph } from '@code-analyzer/intelligence';
import { scoreSubmission } from '../../scripts/architecture-polyeats.js';

const scratch = mkdtempSync(join(tmpdir(), 'service-graph-e2e-'));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function write(root: string, relative: string, lines: readonly string[]): void {
  const parts = relative.split('/');
  let directory = root;
  for (const part of parts.slice(0, -1)) {
    directory = join(directory, part);
    mkdirSync(directory, { recursive: true });
  }
  writeFileSync(
    join(directory, parts[parts.length - 1] as string),
    `${lines.join('\n')}\n`,
    'utf8',
  );
}

describe('service dependency recovery is priced by the corpus grader protocol', () => {
  it('recovers manifest and literal edges and scores them under the default protocol', () => {
    const workspace = join(scratch, 'workspace');
    const gateway = join(workspace, 'gateway');
    const orders = join(workspace, 'orders');
    const inventory = join(workspace, 'inventory');
    for (const root of [gateway, orders, inventory]) mkdirSync(root, { recursive: true });

    write(workspace, 'docker-compose.yml', [
      'services:',
      '  gateway:',
      '    environment:',
      '      - ORDERS_URL=http://orders:8080',
      '  orders:',
      '    environment:',
      '      - INVENTORY_HOST=inventory',
      '      - DATABASE_HOST=postgres',
    ]);
    write(gateway, 'main.go', [
      'package main',
      'func main() {',
      '    url := os.Getenv("ORDERS_URL")',
      '}',
    ]);
    write(orders, 'src/Orders.java', [
      'class Orders {',
      '  String inventory = "http://inventory:5000";',
      '}',
    ]);
    write(inventory, 'app.py', ['import os', 'SELF = "inventory:8080"', '']);

    const options = {
      serviceRoots: new Map([
        ['gateway', gateway],
        ['orders', orders],
        ['inventory', inventory],
      ]),
      manifests: [join(workspace, 'docker-compose.yml')],
    };
    const recovery = recoverServiceGraph(options);

    expect(recovery.services).toEqual(['gateway', 'inventory', 'orders']);
    expect(recovery.edges).toEqual([
      {
        caller: 'gateway',
        callee: 'orders',
        markers: [{ kind: 'manifest-env', path: 'main.go', line: 3, probe: 'ORDERS_URL' }],
      },
      {
        caller: 'orders',
        callee: 'inventory',
        markers: [
          { kind: 'literal-url', path: 'src/Orders.java', line: 2, probe: 'http://inventory' },
        ],
      },
    ]);
    expect(recoverServiceGraph(options)).toEqual(recovery);
    expect(summarizeServiceGraph(recovery)).toBe(
      'Service graph: 3 services, 2 edges (markers: 1 manifest-env, 1 literal-url, 0 literal-host-port)\n',
    );

    const truth = {
      schema_version: '1',
      dataset_version: 'test',
      license: 'test',
      source: { repo: 'test', commit: 'test' },
      nodes: [
        { id: 'gateway', kind: 'service' },
        { id: 'orders', kind: 'service' },
        { id: 'inventory', kind: 'service' },
        { id: 'postgres', kind: 'destination' },
        { id: 'kafka', kind: 'broker' },
      ],
      edges: [
        { caller: 'gateway', callee: 'orders', type: 'http' },
        { caller: 'orders', callee: 'inventory', type: 'http' },
        { caller: 'gateway', callee: 'postgres', type: 'query' },
        { caller: 'inventory', callee: 'kafka', type: 'async' },
        { caller: 'gateway', callee: 'inventory', type: 'async-derived' },
      ],
    };
    const submission = {
      nodes: recovery.services,
      edges: [
        ...recovery.edges.map((edge) => ({ caller: edge.caller, callee: edge.callee })),
        { caller: 'gateway', callee: 'db:postgres' },
        { caller: 'gateway', callee: 'postgres' },
        { caller: 'inventory', callee: 'kafka' },
        { caller: 'gateway', callee: 'inventory' },
        { caller: 'orders', callee: 'gateway' },
      ],
    };

    expect(scoreSubmission(truth, submission)).toEqual({
      correct: 2,
      missing: 0,
      additional: 1,
      goldPairs: 2,
      precision: 0.666667,
      recall: 1,
      f1: 0.8,
    });
  });
});
