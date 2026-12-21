// @code-analyzer/cli E2E — R-300 user story: a maintainer projects, audits and round-trips a gated
// statechart from the terminal on a real checkout.
//
// The story writes real spec/source/label/snapshot files to a temporary directory, runs
// `formal view` through its real action and filesystem seams, reads the emitted chart back, turns
// it into a machine with `formal from-chart`, and proves the chart and the original model are
// checked by the same two engines. The clean repair spec is then diffed against the finding result
// so the terminal prints the resolved defect. Refusal paths sit beside the positive path.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { crossCheck } from '@code-analyzer/intelligence';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  executeFormalFromChart,
  executeFormalView,
  FROM_CHART_SCHEMA,
  FORMAL_VIEW_SCHEMA,
} from '../../packages/cli/src/commands/formal-view.js';
import { processIo } from '../../packages/cli/src/commands/formal.js';

const REPO = join(
  import.meta.url.startsWith('file:') ? new URL('..', import.meta.url).pathname : '',
  '..',
);
const PAID_THRICE = readFileSync(
  join(REPO, 'benchmarks/formal-fixtures/payment-double-charge.ts'),
  'utf8',
);
const CLEAN = readFileSync(join(REPO, 'benchmarks/formal-fixtures/clean-terminal.ts'), 'utf8');

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'formal-view-e2e-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function capture() {
  const out = { stdout: '', stderr: '', exitCode: undefined as number | undefined };
  const io = processIo({
    stdout: (text) => {
      out.stdout += text;
    },
    stderr: (text) => {
      out.stderr += text;
    },
    exit: (code) => {
      out.exitCode = code;
    },
  });
  return { io, out };
}

function write(name: string, bytes: string): string {
  const path = join(root, name);
  writeFileSync(path, bytes, 'utf8');
  return path;
}

function spec(name: string, sourcePath: string, invariant: string, forbidden: string): string {
  return write(
    name,
    JSON.stringify({
      schema: 'code-analyzer/formal-spec/1',
      machine: 'payment-flow',
      file: `${name.replace('.spec.json', '')}.ts`,
      sourcePath,
      initial: 'idle',
      invariants: [{ id: invariant, forbidden: [forbidden] }],
      invariantSentences: { [invariant]: 'a payment must never be charged twice' },
      toolName: 'code-analyzer',
      toolVersion: '1.0.0',
    }),
  );
}

describe('a projected chart is reachable from the CLI and checks like the original model', () => {
  it('projects with labels/theme/audit, round-trips through from-chart, and reports the resolved repair', () => {
    const badSource = write('payment-bad.ts', PAID_THRICE);
    const cleanSource = write('payment-clean.ts', CLEAN);
    const findingSpec = spec('payment-bad.spec.json', badSource, 'NoDoubleCharge', 'done');
    const cleanSpec = spec('payment-clean.spec.json', cleanSource, 'NoChargeback', 'chargeback');
    const labels = write('labels.json', JSON.stringify({ idle: 'Waiting', paying: 'Authorizing' }));
    const snapshot = write(
      'snapshot.json',
      JSON.stringify({
        initial: 'idle',
        invariantIds: ['NoDoubleCharge'],
        states: ['idle', 'paying', 'done'],
        transitions: [
          { from: 'idle', to: 'paying' },
          { from: 'paying', to: 'done' },
          { from: 'done', to: 'paying' },
        ],
      }),
    );
    const viewPath = join(root, 'view.json');

    const first = capture();
    executeFormalView(
      findingSpec,
      { labels, theme: 'blueprint', against: snapshot, format: 'json', output: viewPath },
      first.io,
    );
    expect(first.out.stderr).toBe('');
    expect(first.out.exitCode).toBe(2);
    const viewResult = JSON.parse(readFileSync(viewPath, 'utf8')) as {
      schema: string;
      verdictKind: string;
      view: { chart: string; unchanged: boolean; edgesBefore: number; edgesAfter: number };
      theme: string;
      against: { ok: boolean };
    };
    expect(viewResult.schema).toBe(FORMAL_VIEW_SCHEMA);
    expect(viewResult.verdictKind).toBe('confirmed-finding');
    expect(viewResult.view.unchanged).toBe(true);
    expect(viewResult.view.edgesBefore).toBe(viewResult.view.edgesAfter);
    expect(viewResult.theme).toBe('blueprint');
    expect(viewResult.against.ok).toBe(true);
    expect(viewResult.view.chart).toContain('%% BUG-1: idle -> paying -> done');
    expect(viewResult.view.chart).toContain('Waiting');

    const chartPath = write('payment.mmd', viewResult.view.chart);
    const machine = capture();
    executeFormalFromChart(chartPath, { machine: 'payment-flow', format: 'json' }, machine.io);
    expect(machine.out.exitCode).toBe(0);
    const ir = JSON.parse(machine.out.stdout) as {
      schema: string;
      machine: string;
      initial: string;
      states: string[];
      transitions: { from: string; to: string; label: string }[];
    };
    expect(ir.schema).toBe(FROM_CHART_SCHEMA);
    expect(ir.machine).toBe('payment-flow');
    expect(ir.initial).toBe('idle');
    // The machine parsed out of the rendered chart verifies to the same shortest counterexample.
    const agreed = crossCheck({
      name: ir.machine,
      initial: ir.initial,
      states: ir.states,
      transitions: ir.transitions,
      invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    });
    expect(agreed.kind).toBe('agree');
    if (agreed.kind !== 'agree')
      throw new Error('the two engines disagreed on the projected chart');
    expect(agreed.violations[0]?.counterexample).toEqual(['idle', 'paying', 'done']);

    const repair = capture();
    executeFormalView(cleanSpec, { fixed: viewPath, format: 'text' }, repair.io);
    expect(repair.out.exitCode).toBe(0);
    expect(repair.out.stdout).toContain(
      'fixed: confirmed-finding (1) -> holds (0), resolved=true, introduced=false',
    );

    const missing = capture();
    executeFormalView(join(root, 'absent-spec.json'), { format: 'json' }, missing.io);
    expect(missing.out.exitCode).toBe(1);
    expect(missing.out.stderr).toContain('spec file not found');
  });
});
