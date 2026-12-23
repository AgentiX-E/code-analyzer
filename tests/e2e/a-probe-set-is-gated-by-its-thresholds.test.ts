/**
 * **As a researcher, I gate measured figures against a registered threshold table and get a byte-stable report.**
 *
 * The unit suite exercises the pure functions. This case drives the real CLI with a labelled probe set, a metrics
 * object and a threshold table: an accepted run exits 0 and writes one report; a second run writes the same bytes and
 * `--check` passes; a refused threshold exits non-zero, names the metric and code, and still writes the report; a
 * tampered report fails `--check`; a malformed probe set is refused before any report is written; and a metric that
 * is not a finite number is refused by the CLI rather than serialised as `null`.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const SCRIPT = join(ROOT, 'scripts', 'evidence-report.mjs');
const TSCONFIG = join(ROOT, 'tsconfig.tests.json');

interface Run {
  readonly stdout: string;
  readonly stderr: string;
  readonly status: number;
}

function gate(args: readonly string[]): Run {
  try {
    const stdout = execFileSync(TSX, ['--tsconfig', TSCONFIG, SCRIPT, ...args], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    return { stdout, stderr: '', status: 0 };
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; status?: number };
    return {
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? '',
      status: failure.status ?? 1,
    };
  }
}

const PROBES = {
  schema: 'code-analyzer-probe-set/v1',
  cases: [
    {
      id: 'ranking-basic',
      fixture: 'fixtures/ranking',
      relevant: ['a', 'b'],
      gains: { a: 2, b: 1 },
      decision: { gate: 'emit', allow: true, code: 'OK' },
    },
  ],
};

function writeJson(dir: string, name: string, value: unknown): string {
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify(value), 'utf8');
  return path;
}

describe('a probe set is gated by its threshold table and its report is byte-stable', () => {
  it('writes one report for an accepted run, reproduces it on a second run and rejects drift', () => {
    const dir = mkdtempSync(join(tmpdir(), 'evidence-gate-'));
    const probes = writeJson(dir, 'probes.json', PROBES);
    const metrics = writeJson(dir, 'metrics.json', { recallAt5: 0.92, precisionAt5: 0.71 });
    const thresholds = writeJson(dir, 'thresholds.json', {
      recallAt5: { min: 0.9 },
      precisionAt5: { min: 0.7 },
    });
    const groups = writeJson(dir, 'groups.json', {
      ranked: { cases: 1, metrics: { recallAt5: 0.92 } },
    });
    const out = join(dir, 'report.json');

    const first = gate([
      '--probes',
      probes,
      '--metrics',
      metrics,
      '--thresholds',
      thresholds,
      '--groups',
      groups,
      '--out',
      out,
    ]);
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout).toContain('accepted 2 thresholds, 1 probes, digest=sha256:');
    const bytes = readFileSync(out, 'utf8');

    const second = gate([
      '--probes',
      probes,
      '--metrics',
      metrics,
      '--thresholds',
      thresholds,
      '--groups',
      groups,
      '--out',
      out,
    ]);
    expect(second.status, second.stderr).toBe(0);
    expect(readFileSync(out, 'utf8')).toBe(bytes);

    const checked = gate([
      '--probes',
      probes,
      '--metrics',
      metrics,
      '--thresholds',
      thresholds,
      '--groups',
      groups,
      '--out',
      out,
      '--check',
    ]);
    expect(checked.status, checked.stderr).toBe(0);
    expect(checked.stdout).toContain('(check green)');

    const report = JSON.parse(bytes) as {
      digest: string;
      thresholds: { accepted: boolean; decisions: { metric: string; accepted: boolean }[] };
    };
    expect(report.thresholds.accepted).toBe(true);
    expect(report.thresholds.decisions.map((d) => d.metric)).toEqual(['precisionAt5', 'recallAt5']);

    writeFileSync(out, bytes.replace(report.digest, `sha256:${'0'.repeat(64)}`), 'utf8');
    const drifted = gate([
      '--probes',
      probes,
      '--metrics',
      metrics,
      '--thresholds',
      thresholds,
      '--groups',
      groups,
      '--out',
      out,
      '--check',
    ]);
    expect(drifted.status).toBe(1);
    expect(drifted.stderr).toContain('EVIDENCE-GATE: committed report drifted from recomputation');
  });

  it('refuses a failed threshold with a non-zero exit, names the code, and still writes the report', () => {
    const dir = mkdtempSync(join(tmpdir(), 'evidence-gate-'));
    const probes = writeJson(dir, 'probes.json', PROBES);
    const metrics = writeJson(dir, 'metrics.json', { recallAt5: 0.5 });
    const thresholds = writeJson(dir, 'thresholds.json', {
      recallAt5: { min: 0.9 },
      precisionAt5: { min: 0.7 },
    });
    const out = join(dir, 'report.json');

    const refused = gate([
      '--probes',
      probes,
      '--metrics',
      metrics,
      '--thresholds',
      thresholds,
      '--out',
      out,
    ]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('EVIDENCE-GATE: refused');
    expect(refused.stderr).toContain('recallAt5=0.5:BELOW_MIN');
    expect(refused.stderr).toContain('precisionAt5=missing:MISSING_METRIC');
    const report = JSON.parse(readFileSync(out, 'utf8')) as {
      thresholds: { accepted: boolean; decisions: { code: string }[] };
    };
    expect(report.thresholds.accepted).toBe(false);
    expect(report.thresholds.decisions.map((d) => d.code)).toEqual(['MISSING_METRIC', 'BELOW_MIN']);
  });

  it('refuses malformed probe sets and non-finite metrics before writing anything', () => {
    const dir = mkdtempSync(join(tmpdir(), 'evidence-gate-'));
    const out = join(dir, 'report.json');
    const badProbes = writeJson(dir, 'bad-probes.json', { schema: 'v0', cases: [] });
    const metrics = writeJson(dir, 'metrics.json', { recallAt5: 0.9 });
    const thresholds = writeJson(dir, 'thresholds.json', { recallAt5: { min: 0.8 } });

    const malformed = gate([
      '--probes',
      badProbes,
      '--metrics',
      metrics,
      '--thresholds',
      thresholds,
      '--out',
      out,
    ]);
    expect(malformed.status).toBe(2);
    expect(malformed.stderr).toContain('invalid probe set');

    const badMetrics = writeJson(dir, 'bad-metrics.json', { recallAt5: '0.9' });
    const probes = writeJson(dir, 'probes.json', PROBES);
    const nonFinite = gate([
      '--probes',
      probes,
      '--metrics',
      badMetrics,
      '--thresholds',
      thresholds,
      '--out',
      out,
    ]);
    expect(nonFinite.status).toBe(2);
    expect(nonFinite.stderr).toContain('metric "recallAt5" must be a finite number');

    const missing = gate(['--out', out]);
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain('missing --probes argument');
  });
});
