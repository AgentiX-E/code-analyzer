/**
 * **As a researcher, I read the discovery question's price from the committed draws and the CLI.** (R-340, §397)
 *
 * `martian-discovery-price.mjs --check` reproduces the committed record byte for byte from the two committed budget-7
 * matrices, the corpus and the changed lines; `--assert` holds the reading, the buckets, the addressable population,
 * the bar table, the incumbent precision and the open verdict; a tampered record is refused; the CLI refuses to run
 * with no action; and the dispatch input that runs the fresh arm is wired to the harness that reads it.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-discovery-price.mjs');
const RECORD = join(ROOT, 'benchmarks', 'martian-discovery-price.json');
const HARNESS = readFileSync(join(ROOT, '.github', 'scripts', 'run-martian-harness.mjs'), 'utf8');
const WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'martian-harness.yml'), 'utf8');
const PRICE_WORKFLOW = readFileSync(
  join(ROOT, '.github', 'workflows', 'martian-discovery-price.yml'),
  'utf8',
);

type Draw = {
  key: string;
  run: string;
  matrix: string;
  reading: { comments: number; truePositives: number; f1: number; coreF1: number };
  buckets: { credited: number; cutByBudget: number; namedNotCredited: number; neverNamed: number };
  addressable: {
    neverNamedDiffNamed: number;
    pullRequestsWithAddressable: number;
    maxPerPullRequest: number;
    histogram: Record<string, number>;
  };
  incumbentPrecision: number;
  bars: Array<{ added: number; creditsNeeded: number; precisionNeeded: number | null }>;
  registered: {
    capPerPullRequest: number;
    pullRequests: number;
    maxAdded: number;
    creditsNeeded: number;
    precisionNeeded: number | null;
  };
};

type DiscoveryRecord = {
  version: string;
  budget: number;
  cap: { perPullRequest: number; pullRequests: number; maxAdded: number };
  table: number[];
  rule: string;
  draws: Draw[];
  decision: string;
  summary: string;
  fresh: unknown;
};

function run(args: string[]) {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8' });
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

const load = (): DiscoveryRecord => JSON.parse(readFileSync(RECORD, 'utf8')) as DiscoveryRecord;

describe('the discovery price is read from the committed draws', () => {
  it('reproduces the committed record byte for byte and asserts its arithmetic', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('recomputes byte for byte');
    const asserted = run(['--assert', RECORD]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('passes its arithmetic and pins');
  });

  it('publishes the two draws pinned, the bar table and the open decision', () => {
    const record = load();
    expect(record.version).toBe('martian-discovery-price-v1');
    expect(record.budget).toBe(7);
    expect(record.cap).toEqual({ perPullRequest: 2, pullRequests: 50, maxAdded: 100 });
    expect(record.table).toEqual([10, 20, 50, 100, 150, 200]);
    expect(record.draws.map((draw) => draw.key)).toEqual(['R-336', 'R-337']);
    expect(record.draws.map((draw) => draw.reading.truePositives)).toEqual([63, 62]);
    expect(record.draws.map((draw) => draw.registered.creditsNeeded)).toEqual([21, 23]);
    expect(record.draws.map((draw) => draw.registered.precisionNeeded)).toEqual([0.21, 0.23]);
    expect(record.draws.map((draw) => draw.incumbentPrecision)).toEqual([0.3938, 0.3758]);
    expect(record.draws.map((draw) => draw.addressable.neverNamedDiffNamed)).toEqual([48, 38]);
    expect(record.draws.map((draw) => draw.addressable.pullRequestsWithAddressable)).toEqual([
      30, 25,
    ]);
    expect(record.decision).toBe('discovery-open');
    const fresh = record.fresh as {
      run: string;
      verdict: string;
      reading: { comments: number; truePositives: number; f1: number; coreF1: number };
      registered: { creditsNeeded: number; precisionNeeded: number };
      counters: { discoveryCalls: number; discoveryFiled: number };
      spendUsd: number;
      judgeUnanswered: number;
    };
    expect(fresh).not.toBeNull();
    expect(fresh.run).toBe('51727874018');
    expect(fresh.verdict).toBe('above-mean');
    expect(fresh.reading).toMatchObject({
      comments: 189,
      truePositives: 76,
      f1: 0.4199,
      coreF1: 0.415,
    });
    expect(fresh.registered).toMatchObject({ creditsNeeded: 14, precisionNeeded: 0.14 });
    expect(fresh.counters).toMatchObject({ discoveryCalls: 50, discoveryFiled: 65 });
    expect(fresh.judgeUnanswered).toBe(0);
    expect(fresh.spendUsd).toBeCloseTo(1.029008, 5);
  });

  it('refuses a tampered record and a run with no action', () => {
    const tampered = load();
    tampered.decision = 'discovery-closed';
    const dir = mkdtempSync(join(tmpdir(), 'discovery-e2e-'));
    const path = join(dir, 'tampered.json');
    writeFileSync(path, `${JSON.stringify(tampered, null, 2)}\n`);
    const refused = run(['--assert', path]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('decision');
    const silent = run([]);
    expect(silent.status).toBe(2);
    expect(silent.stderr).toContain('usage: node scripts/martian-discovery-price.mjs');
  });

  it('reproduces the repeat record with its own draw and holds its refused verdict', () => {
    const repeatPath = join(ROOT, 'benchmarks', 'martian-discovery-repeat.json');
    const checked = run([
      '--fresh',
      'benchmarks/martian-pool-matrix-agent-fold-b7-discovery-repeat.json',
      '--harness',
      'benchmarks/martian-harness-agent-fold-b7-discovery-repeat.json',
      '--field',
      'benchmarks/martian-field-agent-fold-b7-discovery-repeat.json',
      '--run',
      '51736170319',
      '--check',
      repeatPath,
    ]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('recomputes byte for byte');
    const record = JSON.parse(readFileSync(repeatPath, 'utf8')) as DiscoveryRecord;
    const fresh = record.fresh as {
      run: string;
      verdict: string;
      reading: {
        comments: number;
        truePositives: number;
        f1: number;
        coreTruePositives: number;
        coreF1: number;
      };
      registered: { creditsNeeded: number; precisionNeeded: number };
      counters: { discoveryCalls: number; discoveryFiled: number; discoveryCapped: number };
      spendUsd: number;
      judgeUnanswered: number;
    };
    expect(fresh.run).toBe('51736170319');
    expect(fresh.verdict).toBe('refused');
    expect(fresh.reading).toMatchObject({
      comments: 201,
      truePositives: 68,
      f1: 0.3636,
      coreTruePositives: 66,
      coreF1: 0.3677,
    });
    expect(fresh.registered).toMatchObject({ creditsNeeded: 24, precisionNeeded: 0.24 });
    expect(fresh.counters).toMatchObject({
      discoveryCalls: 50,
      discoveryFiled: 60,
      discoveryCapped: 0,
    });
    expect(fresh.spendUsd).toBeCloseTo(2.018514, 5);
    expect(fresh.judgeUnanswered).toBe(0);
    const asserted = run(['--assert', repeatPath]);
    expect(asserted.status).toBe(0);
  });

  it('wires the discovery input from the workflow through the harness to the agent option', () => {
    expect(WORKFLOW).toMatch(
      /agent_discovery:\n\s+description: '[^']*'\n\s+required: false\n\s+type: choice\n\s+default: 'off'\n\s+options: \['off', 'on'\]/u,
    );
    expect(WORKFLOW).toContain("MARTIAN_AGENT_DISCOVERY: ${{ inputs.agent_discovery || 'off' }}");
    expect(HARNESS).toContain("process.env['MARTIAN_AGENT_DISCOVERY'] ?? 'off'");
    expect(HARNESS).toContain('...(AGENT ? { agentDiscovery: AGENT_DISCOVERY } : {})');
    expect(HARNESS).toContain('discovery: AGENT_DISCOVERY');
    expect(HARNESS).toContain('agentCounters.discoveryCalls += outcome.ledger.discoveryCalls');
    expect(PRICE_WORKFLOW).toContain(
      'node scripts/martian-discovery-price.mjs --check benchmarks/martian-discovery-price.json',
    );
    expect(PRICE_WORKFLOW).toContain(
      'node scripts/martian-discovery-price.mjs --assert benchmarks/martian-discovery-price.json',
    );
  });
});
