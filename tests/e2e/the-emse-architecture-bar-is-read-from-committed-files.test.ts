// @code-analyzer — the EMSE 2025 architecture-recovery reading is driven through the CLI from extracted files
//
// The user story: a maintainer who wants to compare a recovery tool with the published EMSE 2025 comparison stages
// the pinned package subset, runs the reading and keeps its artifact true. This suite drives the command as a
// process over a synthetic two-application package shaped exactly like the replication package's own files (all seven
// tool directories, ground-truth sections, processed-item records, FP blocks), then over the committed artifact:
// `--out` writes it, `--check` recomputes byte for byte, `--assert` holds its identities, a tampered artifact and a
// moved input are refused, and a missing mode exits 2.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { spawnSync } from 'node:child_process';
import { afterAll, describe, expect, it } from 'vitest';

const SCRIPT = 'scripts/emse-architecture-reading.mjs';
const COMMITTED = 'benchmarks/emse-architecture-reading.json';
const scratch = mkdtempSync(join(tmpdir(), 'emse-reading-e2e-'));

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

/** **A two-application package shaped like the replication package's subset.** */
function packageDir(): string {
  const root = mkdtempSync(join(scratch, 'package-'));
  write(root, 'tool_comparison/groundtruth_textual/a.txt', [
    'Components:',
    'a1',
    'a2',
    '',
    'Connections:',
    'a1 -> a2',
    '',
    'Endpoints:',
    'a1: "/"',
  ]);
  write(root, 'tool_comparison/groundtruth_textual/b.txt', [
    'Components:',
    'b1',
    '',
    'Connections:',
    'b1 -> b1',
    '',
    'Endpoints:',
    'b1: "/"',
  ]);
  const dir = 'tool_comparison/results/recovery_correctness/processed_results';
  for (const app of ['a', 'b']) {
    const ok = app === 'a' ? ['a1', 'a2'] : ['b1'];
    write(root, `${dir}/code2DFD/${app}-code2DFD-processed.txt`, [
      'Components:',
      ...ok.map((name) => `TP ${name}`),
      'Connections:',
      app === 'a' ? 'TP a1 -> a2' : 'TP b1 -> b1',
      'Endpoints:',
      app === 'a' ? 'TP(1) a1: "/"' : 'TP(1) b1: "/"',
    ]);
    write(root, `${dir}/Prophet/${app}-Prophet-processed.txt`, [
      'Components:',
      ...ok.map((name) => `TP ${name}`),
      'Connections:',
      app === 'a' ? 'TP a1 -> a2' : 'TP b1 -> b1',
      ...(app === 'a' ? ['FP:', 'a2 -> a1'] : []),
    ]);
    write(root, `${dir}/RAD-source/${app}-RAD-source-processed.txt`, [
      'Components:',
      ...ok.map((name) => `/ ${name}`),
      'Connections:',
      app === 'a' ? 'TP a1 -> a2' : 'TP b1 -> b1',
      'Endpoints:',
      app === 'a' ? 'TP(1) a1: "/"' : 'TP(1) b1: "/"',
    ]);
  }
  write(root, `${dir}/RAD/a-RAD-processed.txt`, [
    'Components:',
    '/ a1',
    '/ a2',
    'Connections:',
    'TP a1 -> a2',
    'Endpoints:',
    'TP(1) a1: "/"',
  ]);
  write(root, `${dir}/MicroDepGraph/a-MicroDepGraph-processed.txt`, [
    'Components:',
    'TP a1',
    'TP a2',
    'Connections:',
    'TP a1 -> a2',
  ]);
  write(root, `${dir}/attack-graph-generator/a-attack-graph-generator-processed.txt`, [
    'Components:',
    'TP a1',
    'TP a2',
    'Connections:',
    'TP a1 -> a2',
    'FP',
    'outside',
    'outside - a1',
  ]);
  write(root, `${dir}/microMiner/a-microMiner-processed.txt`, [
    'Components:',
    'TP a1',
    'TP a2',
    'FP:',
    'extra',
  ]);
  return root;
}

function run(args: string[]) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('the EMSE 2025 architecture-recovery reading CLI', () => {
  it('writes, recomputes and asserts a reading from an extracted package', () => {
    const corpus = packageDir();
    const out = join(scratch, 'reading.json');
    const written = run(['--corpus', corpus, '--out', out]);
    expect(written.status).toBe(0);
    expect(written.stdout).toContain(`EMSE-ARCHITECTURE-READING ${out} written`);
    expect(written.stdout).toContain('2 applications, 3 components, 2 connections, 2 endpoints');
    const reading = JSON.parse(readFileSync(out, 'utf8'));
    expect(reading.corpus).toMatchObject({
      applications: 2,
      components: 3,
      connections: 2,
      endpoints: 2,
    });
    expect(reading.best.name).toBe('code2DFD');
    expect(reading.best.f1).toBe(1);

    const checked = run(['--corpus', corpus, '--check', out]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('is the recomputation, byte for byte');

    const asserted = run(['--corpus', corpus, '--assert', out]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('EMSE-ARCHITECTURE-READING green: 2 applications');
  });

  it('asserts the committed reading without needing the corpus', () => {
    const corpus = packageDir();
    const asserted = run(['--corpus', corpus, '--assert', COMMITTED]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain(
      '17 applications, 182 components, 385 connections, 160 endpoints',
    );
    expect(asserted.stdout).toContain('best code2DFD P 94.19 % R 80.33 % F1 0.8671');
  });

  it('refuses a tampered reading, a moved input and a missing mode', () => {
    const corpus = packageDir();
    const out = join(scratch, 'tampered.json');
    run(['--corpus', corpus, '--out', out]);
    const reading = JSON.parse(readFileSync(out, 'utf8'));
    reading.best.f1 = 1;
    delete reading.best.precision;
    const tampered = join(scratch, 'tampered-2.json');
    writeFileSync(tampered, JSON.stringify(reading));
    const refused = run(['--corpus', corpus, '--assert', tampered]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('failed its own arithmetic');

    const before = join(scratch, 'before.json');
    run(['--corpus', corpus, '--out', before]);
    const processed = join(
      corpus,
      'tool_comparison/results/recovery_correctness/processed_results/MicroDepGraph/a-MicroDepGraph-processed.txt',
    );
    writeFileSync(processed, `${readFileSync(processed, 'utf8')}FP:\nextra-2\n`, 'utf8');
    const stale = run(['--corpus', corpus, '--check', before]);
    expect(stale.status).toBe(1);
    expect(stale.stderr).toContain('is not the recomputation');

    const missing = run([]);
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain('usage: node scripts/emse-architecture-reading.mjs');

    const absent = run(['--corpus', join(scratch, 'no-such-corpus'), '--assert', before]);
    expect(absent.status).toBe(1);
    expect(absent.stderr).toContain('holds no tool_comparison');
  });
});
