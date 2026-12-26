/**
 * **As a researcher, I read the §421 paid title draw from its committed files against the rule fixed before it ran.**
 *
 * `martian-agent-title-draw.mjs --check` recomputes the committed record byte for byte from the matrix, harness
 * artifact, field record and golden corpus; `--assert` holds the pre-registered configuration, every acceptance
 * check and the two floors; a tampered record is refused; the CLI refuses to run with no action; and the CI gate
 * runs both commands on the record.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-agent-title-draw.mjs');
const RECORD = join(ROOT, 'benchmarks', 'martian-agent-title-draw.json');
const WORKFLOW = join(ROOT, '.github', 'workflows', 'martian-agent-title-draw.yml');

function run(args: string[]) {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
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

const load = () => JSON.parse(readFileSync(RECORD, 'utf8')) as { verdict: string };

describe('the title draw is read from its committed files', () => {
  it('rebuilds the committed record byte for byte and prints the verdict', () => {
    const verdict = load().verdict;
    const result = run(['--check', 'benchmarks/martian-agent-title-draw.json']);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('is the recomputation, byte for byte (idem)');
    expect(result.stdout).toContain(`MARTIAN-AGENT-TITLE-DRAW ${verdict}`);
  });

  it('asserts the pre-registered configuration, checks and rule and prints the green line', () => {
    const verdict = load().verdict;
    const result = run(['--assert', 'benchmarks/martian-agent-title-draw.json']);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(
      /title draw green: \d+ comments \/ \d+ TP, all-173 \d\.\d{4} \/ Core-158 \d\.\d{4} against floors 0\.3858 \/ 0\.3735 -> title-floor-(?:cleared|missed)/u,
    );
    expect(result.stdout.trim().split('\n').at(-1)).toBe(`MARTIAN-AGENT-TITLE-DRAW ${verdict}`);
  });

  it('writes a scratch record whose bytes equal the committed one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'title-draw-'));
    const out = join(dir, 'draw.json');
    const result = run(['--out', out]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`MARTIAN-AGENT-TITLE-DRAW ${out} written`);
    expect(readFileSync(out, 'utf8')).toBe(readFileSync(RECORD, 'utf8'));
  });

  it('refuses a record whose verdict was flipped, in both --assert and --check', () => {
    const dir = mkdtempSync(join(tmpdir(), 'title-draw-tamper-'));
    const record = load() as { verdict: string };
    record.verdict =
      record.verdict === 'title-floor-cleared' ? 'title-floor-missed' : 'title-floor-cleared';
    const tampered = join(dir, 'tampered.json');
    writeFileSync(tampered, `${JSON.stringify(record, null, 2)}\n`);

    const asserted = run(['--assert', tampered]);
    expect(asserted.status).toBe(1);
    expect(asserted.stderr).toContain('failed its own arithmetic');
    expect(asserted.stderr).toContain('verdict is not the pre-registered rule');

    const checked = run(['--check', tampered]);
    expect(checked.status).toBe(1);
    expect(checked.stderr).toContain('is not the recomputation');
  });

  it('refuses a draw whose harness does not carry the pre-registered configuration', () => {
    const dir = mkdtempSync(join(tmpdir(), 'title-draw-harness-'));
    const harnessPath = join(dir, 'harness.json');
    const harness = JSON.parse(
      readFileSync(join(ROOT, 'benchmarks', 'martian-harness-agent-fold-b7-title.json'), 'utf8'),
    ) as { configuration: Record<string, unknown> };
    harness.configuration['agentTitle'] = 'off';
    writeFileSync(harnessPath, JSON.stringify(harness));
    const result = run([
      '--assert',
      'benchmarks/martian-agent-title-draw.json',
      '--harness',
      harnessPath,
    ]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('does not match the pre-registered run');
  });

  it('prints usage and exits 2 with no action', () => {
    const result = run([]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('usage: node scripts/martian-agent-title-draw.mjs');
  });

  it('names both commands in the CI gate', () => {
    const workflow = readFileSync(WORKFLOW, 'utf8');
    expect(workflow).toContain(
      'node scripts/martian-agent-title-draw.mjs --check benchmarks/martian-agent-title-draw.json',
    );
    expect(workflow).toContain(
      'node scripts/martian-agent-title-draw.mjs --assert benchmarks/martian-agent-title-draw.json',
    );
    expect(workflow).toContain('actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7');
  });
});
