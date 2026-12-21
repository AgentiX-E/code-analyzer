import { describe, expect, it } from 'vitest';

import {
  createFormalFromChartCommand,
  createFormalViewCommand,
  executeFormalFromChart,
  executeFormalView,
  formatFormalViewResult,
  formatFromChartResult,
  FROM_CHART_SCHEMA,
  FORMAL_VIEW_SCHEMA,
  runFormalFromChart,
  runFormalView,
  type FormalViewResult,
} from '../commands/formal-view.js';

import type { FormalCommandIo, FormalSpec } from '../commands/formal.js';

function parseJson<T>(text: string): T {
  return JSON.parse(text) as T;
}

const DOUBLE_CHARGE = [
  'class Payment {',
  '  state = "idle";',
  '  transition(): void {',
  '    switch (this.state) {',
  "      case 'idle': this.state = 'paying'; break;",
  "      case 'paying': this.state = 'done'; break;",
  "      case 'done': this.state = 'paying'; break;",
  '    }',
  '  }',
  '}',
].join('\n');

const CLEAN = DOUBLE_CHARGE.replace("      case 'done': this.state = 'paying'; break;\n", '');

const CHART = [
  'stateDiagram-v2',
  '    [*] --> idle',
  '    idle --> paying',
  '    paying --> done',
].join('\n');

function spec(overrides: Partial<FormalSpec> = {}): FormalSpec {
  return {
    schema: 'code-analyzer/formal-spec/1',
    machine: 'payment-flow',
    file: 'payment.ts',
    sourcePath: '/repo/payment.ts',
    initial: 'idle',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    invariantSentences: { NoDoubleCharge: 'never charge twice' },
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    ...overrides,
  };
}

function reader(map: Record<string, string>): (path: string) => string {
  return (path) => {
    const value = map[path];
    if (value === undefined) throw new Error(`ENOENT: ${path}`);
    return value;
  };
}

function io(
  files: Record<string, string>,
  overrides: Partial<FormalCommandIo> = {},
): FormalCommandIo & { out: { stdout: string; stderr: string; exitCode: number | undefined } } {
  const out = { stdout: '', stderr: '', exitCode: undefined as number | undefined };
  return {
    out,
    exists: (path) => path in files,
    readFile: (path) => {
      const value = files[path];
      if (value === undefined) throw new Error(`ENOENT: ${path}`);
      return value;
    },
    writeFile: (path, bytes) => {
      files[path] = bytes;
    },
    stdout: (text) => {
      out.stdout += text;
    },
    stderr: (text) => {
      out.stderr += text;
    },
    exit: (code) => {
      out.exitCode = code;
    },
    ...overrides,
  };
}

const SNAPSHOT = JSON.stringify({
  initial: 'idle',
  invariantIds: ['NoDoubleCharge'],
  states: ['idle', 'paying', 'done'],
  transitions: [
    { from: 'idle', to: 'paying' },
    { from: 'paying', to: 'done' },
    { from: 'done', to: 'paying' },
  ],
});

describe('R-300 runFormalView — project, theme, audit and diff without re-verifying', () => {
  it('projects a confirmed finding with labels, theme, passing audit and a resolved-free baseline', () => {
    const labels = JSON.stringify({ idle: 'Waiting', paying: 'Authorizing' });
    const baseline = JSON.stringify({
      schema: FORMAL_VIEW_SCHEMA,
      ok: true,
      verdict: { kind: 'confirmed-finding', violations: [{ counterexample: ['idle'] }] },
    });
    const result = runFormalView(
      spec(),
      reader({
        '/repo/payment.ts': DOUBLE_CHARGE,
        'labels.json': labels,
        'snapshot.json': SNAPSHOT,
        'baseline.json': baseline,
      }),
      {
        labels: 'labels.json',
        theme: 'blueprint',
        against: 'snapshot.json',
        fixed: 'baseline.json',
      },
    );
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(2);
    expect(result.verdictKind).toBe('confirmed-finding');
    expect(result.view?.unchanged).toBe(true);
    expect(result.view?.edgesBefore).toBe(result.view?.edgesAfter);
    expect(result.view?.labelsApplied).toBe(2);
    expect(result.view?.chart).toContain('%% BUG-1:');
    expect(result.view?.chart).toContain('%% theme: blueprint');
    expect(result.theme).toBe('blueprint');
    expect(result.against).toMatchObject({ ok: true, stateCount: 3, edgeCount: 3, ruleCount: 1 });
    expect(result.fixed).toMatchObject({
      beforeKind: 'confirmed-finding',
      afterKind: 'confirmed-finding',
      delta: 0,
      resolved: false,
      introduced: false,
    });
  });

  it('accepts a verify-result baseline, reports an introduced defect, and handles a clean holds run', () => {
    const verifyBaseline = JSON.stringify({
      delivery: { verdict: { kind: 'holds' } },
    });
    const introduced = runFormalView(
      spec({ sourcePath: '/repo/payment.ts' }),
      reader({ '/repo/payment.ts': DOUBLE_CHARGE, 'base.json': verifyBaseline }),
      { fixed: 'base.json' },
    );
    expect(introduced.fixed?.introduced).toBe(true);
    expect(introduced.view?.labelsApplied).toBe(0);
    expect(introduced.theme).toBeUndefined();
    expect(introduced.against).toBeUndefined();

    const clean = runFormalView(
      spec({
        sourcePath: '/repo/clean.ts',
        invariants: [{ id: 'NoChargeback', forbidden: ['ghost'] }],
      }),
      reader({ '/repo/clean.ts': CLEAN }),
    );
    expect(clean.ok).toBe(true);
    expect(clean.exitCode).toBe(0);
    expect(clean.verdictKind).toBe('holds');
    expect(clean.fixed).toBeUndefined();

    const minimalSnapshot = JSON.stringify({
      initial: 'idle',
      invariantIds: ['NoDoubleCharge'],
    });
    const minimalAudit = runFormalView(
      spec(),
      reader({ '/repo/payment.ts': DOUBLE_CHARGE, 's.json': minimalSnapshot }),
      { against: 's.json' },
    );
    expect(minimalAudit.against?.ok).toBe(true);
  });

  it('supports every theme name and refuses an unknown theme', () => {
    for (const theme of ['default', 'blueprint', 'sketch']) {
      const result = runFormalView(spec(), reader({ '/repo/payment.ts': DOUBLE_CHARGE }), {
        theme,
      });
      expect(result.theme).toBe(theme);
      expect(result.view?.chart).toContain(`%% theme: ${theme}`);
    }
    const bad = runFormalView(spec(), reader({ '/repo/payment.ts': DOUBLE_CHARGE }), {
      theme: 'neon',
    });
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain("unknown theme 'neon'");
    expect(bad.exitCode).toBe(1);
  });

  it('refuses missing resources and malformed labels, snapshots and baselines', () => {
    const noSource = runFormalView(spec(), reader({}));
    expect(noSource.ok).toBe(false);
    expect(noSource.error).toContain('/repo/payment.ts');

    const map = (extra: Record<string, string>) => ({
      '/repo/payment.ts': DOUBLE_CHARGE,
      ...extra,
    });
    expect(runFormalView(spec(), reader(map({})), { labels: 'missing.json' }).error).toContain(
      'labels:',
    );
    expect(
      runFormalView(spec(), reader(map({ 'l.json': '[]' })), { labels: 'l.json' }).error,
    ).toContain('labels:');
    expect(
      runFormalView(spec(), reader(map({ 'l.json': '{"idle":2}' })), { labels: 'l.json' }).error,
    ).toContain("label for 'idle'");
    expect(
      runFormalView(spec(), reader(map({ 'l.json': 'nope' })), { labels: 'l.json' }).error,
    ).toContain('labels:');

    const againstError = (snapshot: string) =>
      runFormalView(spec(), reader(map({ 's.json': snapshot })), { against: 's.json' }).error;
    expect(againstError('[]')).toContain('snapshot must be a JSON object');
    expect(againstError('{}')).toContain("missing string 'initial'");
    expect(againstError('{"initial":"idle"}')).toContain("string array 'invariantIds'");
    expect(againstError('{"initial":"idle","invariantIds":[1]}')).toContain(
      "string array 'invariantIds'",
    );
    expect(againstError('{"initial":"idle","invariantIds":[],"states":"x"}')).toContain(
      "'states' must be a string array",
    );
    expect(againstError('{"initial":"idle","invariantIds":[],"states":["a",3]}')).toContain(
      "'states' must be a string array",
    );
    expect(againstError('{"initial":"idle","invariantIds":[],"transitions":{}}')).toContain(
      "'transitions' must be an array",
    );
    expect(againstError('{"initial":"idle","invariantIds":[],"transitions":[null]}')).toContain(
      "string 'from' and 'to'",
    );
    expect(
      againstError('{"initial":"idle","invariantIds":[],"transitions":[{"from":"a"}]}'),
    ).toContain("string 'from' and 'to'");
    expect(runFormalView(spec(), reader(map({})), { against: 'absent.json' }).error).toContain(
      'against:',
    );

    const fixedError = (baseline: string) =>
      runFormalView(spec(), reader(map({ 'b.json': baseline })), { fixed: 'b.json' }).error;
    expect(fixedError('[]')).toContain('baseline must be a JSON object');
    expect(fixedError('{"delivery":null}')).toContain("verdict with a string 'kind'");
    expect(fixedError('{"verdict":{"kind":3}}')).toContain("verdict with a string 'kind'");
    expect(runFormalView(spec(), reader(map({})), { fixed: 'absent.json' }).error).toContain(
      'fixed:',
    );
  });

  it('audits disagreement and exits 1 when the snapshot contradicts the chart or SARIF', () => {
    const mismatched = JSON.stringify({
      initial: 'other',
      invariantIds: ['NoOther'],
      states: ['idle'],
      transitions: [{ from: 'idle', to: 'ghost' }],
    });
    const result = runFormalView(
      spec(),
      reader({ '/repo/payment.ts': DOUBLE_CHARGE, 's.json': mismatched }),
      {
        against: 's.json',
        theme: 'sketch',
      },
    );
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(1);
    expect(result.against?.ok).toBe(false);
    expect(result.against?.issues.length).toBeGreaterThan(0);
  });
});

describe('R-300 formatFormalViewResult and runFormalFromChart', () => {
  it('formats ok and failed view results in text and json', () => {
    const ok = runFormalView(
      spec(),
      reader({
        '/repo/payment.ts': DOUBLE_CHARGE,
        's.json': SNAPSHOT,
        'l.json': '{"idle":"Waiting"}',
        'b.json': JSON.stringify({ verdict: { kind: 'holds' } }),
      }),
      { labels: 'l.json', theme: 'blueprint', against: 's.json', fixed: 'b.json' },
    );
    const json = parseJson<Record<string, unknown>>(formatFormalViewResult(ok, 'json'));
    expect(json['schema']).toBe(FORMAL_VIEW_SCHEMA);
    expect(json['ok']).toBe(true);
    expect(json['theme']).toBe('blueprint');
    expect(json['view']).toBeTruthy();
    expect(json['against']).toBeTruthy();

    const text = formatFormalViewResult(ok, 'text');
    expect(text).toContain('VIEW confirmed-finding: edges 4 -> 4, unchanged=true');
    expect(text).toContain('theme: blueprint');
    expect(text).toContain('against: ok=true states=3 edges=3 rules=1');
    expect(text).toContain(
      'fixed: holds (0) -> confirmed-finding (1), resolved=false, introduced=true',
    );
    expect(text).toContain('--- chart ---');

    const minimal: FormalViewResult = {
      ok: true,
      exitCode: 0,
      verdictKind: 'holds',
      verdict: { kind: 'holds', reachableCount: 0 },
      view: {
        chart: CHART,
        verdictKind: 'holds',
        edgesBefore: 2,
        edgesAfter: 2,
        labelsApplied: 0,
        unchanged: true,
      },
    };
    expect(formatFormalViewResult(minimal, 'text')).not.toContain('theme:');
    expect(
      parseJson<Record<string, unknown>>(formatFormalViewResult(minimal, 'json'))['theme'],
    ).toBeUndefined();

    const failed = runFormalView(spec(), reader({}));
    expect(formatFormalViewResult(failed, 'text')).toBe(
      'ERROR: cannot read source: ENOENT: /repo/payment.ts',
    );
    expect(parseJson<Record<string, unknown>>(formatFormalViewResult(failed, 'json'))['ok']).toBe(
      false,
    );

    const withIssues: FormalViewResult = {
      ...minimal,
      exitCode: 1,
      against: {
        ok: false,
        issues: ['chart state ghost is not declared in spec'],
        stateCount: 1,
        edgeCount: 0,
        ruleCount: 0,
      },
    };
    expect(formatFormalViewResult(withIssues, 'text')).toContain('issue: chart state ghost');
  });

  it('converts an accepted chart to a machine and refuses a malformed chart', () => {
    const ok = runFormalFromChart(CHART, 'payment');
    expect(ok).toMatchObject({ ok: true, exitCode: 0, machine: 'payment', initial: 'idle' });
    expect(ok.states).toEqual(['idle', 'paying', 'done']);
    expect(ok.transitions).toHaveLength(2);

    const json = parseJson<Record<string, unknown>>(formatFromChartResult(ok, 'json'));
    expect(json['schema']).toBe(FROM_CHART_SCHEMA);
    expect(json['initial']).toBe('idle');
    const text = formatFromChartResult(ok, 'text');
    expect(text).toContain('FROM-CHART payment: initial=idle, states=3, transitions=2');
    expect(text).toContain('  state: paying');

    const bad = runFormalFromChart('flowchart TD', 'x');
    expect(bad.ok).toBe(false);
    expect(bad.exitCode).toBe(1);
    expect(formatFromChartResult(bad, 'text')).toContain('ERROR:');
    expect(parseJson<Record<string, unknown>>(formatFromChartResult(bad, 'json'))['ok']).toBe(
      false,
    );
  });
});

describe('R-300 formal view/from-chart command actions and wiring', () => {
  it('executes formal view to stdout, to a file, and refuses bad input or format', () => {
    const specText = JSON.stringify(spec());
    const files = { 'spec.json': specText, '/repo/payment.ts': DOUBLE_CHARGE };
    const okIo = io(files);
    executeFormalView('spec.json', { format: 'json' }, okIo);
    expect(okIo.out.exitCode).toBe(2);
    expect(parseJson<Record<string, unknown>>(okIo.out.stdout)['schema']).toBe(FORMAL_VIEW_SCHEMA);

    const outIo = io({ ...files });
    executeFormalView('spec.json', { output: 'out.txt' }, outIo);
    expect(outIo.out.stdout).toBe('');
    expect(outIo.out.exitCode).toBe(2);
    expect(outIo.readFile('out.txt')).toContain('VIEW confirmed-finding');

    const missingIo = io({});
    executeFormalView('absent.json', {}, missingIo);
    expect(missingIo.out.stderr).toContain('spec file not found');
    expect(missingIo.out.exitCode).toBe(1);

    const badSpecIo = io({ 'bad.json': '{' });
    executeFormalView('bad.json', {}, badSpecIo);
    expect(badSpecIo.out.stderr).toContain('[code-analyzer]');

    const badFormatIo = io({ ...files });
    executeFormalView('spec.json', { format: 'yaml' }, badFormatIo);
    expect(badFormatIo.out.stderr).toContain("unsupported format 'yaml'");
    expect(badFormatIo.out.exitCode).toBe(1);
  });

  it('executes formal from-chart to stdout, to a file, and refuses missing input or bad format', () => {
    const okIo = io({ 'chart.mmd': CHART });
    executeFormalFromChart('chart.mmd', {}, okIo);
    expect(okIo.out.exitCode).toBe(0);
    expect(JSON.parse(okIo.out.stdout)).toMatchObject({
      schema: FROM_CHART_SCHEMA,
      machine: 'from-chart',
      initial: 'idle',
    });

    const textIo = io({ 'chart.mmd': CHART });
    executeFormalFromChart(
      'chart.mmd',
      { machine: 'payment', format: 'text', output: 'ir.txt' },
      textIo,
    );
    expect(textIo.out.stdout).toBe('');
    expect(textIo.readFile('ir.txt')).toContain('FROM-CHART payment');

    const missingIo = io({});
    executeFormalFromChart('missing.mmd', {}, missingIo);
    expect(missingIo.out.stderr).toContain('chart file not found');
    expect(missingIo.out.exitCode).toBe(1);

    const badFormatIo = io({ 'chart.mmd': CHART });
    executeFormalFromChart('chart.mmd', { format: 'yaml' }, badFormatIo);
    expect(badFormatIo.out.stderr).toContain("unsupported format 'yaml'");
    expect(badFormatIo.out.exitCode).toBe(1);
  });

  it('wires both subcommands through commander', () => {
    const files = {
      'spec.json': JSON.stringify(spec()),
      '/repo/payment.ts': DOUBLE_CHARGE,
      'chart.mmd': CHART,
    };
    const viewIo = io(files);
    const view = createFormalViewCommand(viewIo);
    expect(view.name()).toBe('view');
    view.parse(['node', 'view', 'spec.json', '--format', 'json']);
    expect(viewIo.out.exitCode).toBe(2);
    expect(parseJson<Record<string, unknown>>(viewIo.out.stdout)['schema']).toBe(
      FORMAL_VIEW_SCHEMA,
    );

    const chartIo = io(files);
    const chart = createFormalFromChartCommand(chartIo);
    expect(chart.name()).toBe('from-chart');
    chart.parse(['node', 'from-chart', 'chart.mmd', '--machine', 'payment']);
    expect(chartIo.out.exitCode).toBe(0);
    expect(parseJson<Record<string, unknown>>(chartIo.out.stdout)['machine']).toBe('payment');
  });
});
