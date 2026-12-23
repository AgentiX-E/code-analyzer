/**
 * **As a researcher, I read why the fold confirmation missed its prediction from committed files and the CLI.** (R-329, §377)
 *
 * The unit suite recomputes the gap arithmetic. This case runs the real `martian-fold-gap.mjs` against the committed
 * prediction, matrices, flags and golden corpus: `--check` must reproduce the record byte for byte, `--assert` holds
 * its identities, a tampered record is refused, and `--flags-from` reads concern counts out of a run's own comment
 * bodies in a temporary artifact directory.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-fold-gap.mjs');
const RECORD = join(ROOT, 'benchmarks', 'martian-fold-gap.json');

function run(args: string[]): { stdout: string; stderr: string; status: number } {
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

describe('the fold gap is read from the committed files', () => {
  it('reproduces the committed record byte for byte and passes its assertions', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('is the recomputation, byte for byte');
    const asserted = run(['--assert', RECORD]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('fold gap green');
    const record = JSON.parse(readFileSync(RECORD, 'utf8'));
    expect(record.gap).toMatchObject({ f1: -0.0106, coreF1: -0.0112 });
    expect(record.folds.folded.creditRate).toBe(0.6038);
  });

  it('refuses a tampered gap record', () => {
    const record = JSON.parse(readFileSync(RECORD, 'utf8'));
    record.gap.f1 = record.gap.f1 - 0.01;
    const dir = mkdtempSync(join(tmpdir(), 'fold-gap-'));
    const tampered = join(dir, 'tampered.json');
    writeFileSync(tampered, JSON.stringify(record, null, 2));
    expect(run(['--check', tampered]).status).toBe(1);
    expect(run(['--assert', tampered]).status).toBe(1);
  });

  it('reads fold flags out of a run artifact directory and prints its totals', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fold-gap-flags-'));
    const flags = JSON.parse(
      readFileSync(join(ROOT, 'benchmarks', 'martian-fold-flags-agent-fold.json'), 'utf8'),
    );
    const benchmarkData: Record<string, unknown> = {};
    let total = 0;
    for (const [url, concerns] of Object.entries<number[]>(flags.prs)) {
      total += concerns.length;
      benchmarkData[url] = {
        reviews: [
          {
            tool: 'agentix-e',
            review_comments: concerns.map((_, at) => ({
              body:
                url.endsWith('/8087') && at === 0 ? 'anchor\n\nAlso at line 2: further' : 'single',
            })),
          },
        ],
      };
    }
    writeFileSync(join(dir, 'martian-benchmark-data.json'), JSON.stringify(benchmarkData));
    const before = readFileSync(
      join(ROOT, 'benchmarks', 'martian-fold-flags-agent-fold.json'),
      'utf8',
    );
    try {
      const out = run(['--flags-from', dir, '--run', '1']);
      expect(out.status).toBe(0);
      expect(out.stdout).toContain('MARTIAN-FOLD-GAP');
      const written = JSON.parse(
        readFileSync(join(ROOT, 'benchmarks', 'martian-fold-flags-agent-fold.json'), 'utf8'),
      );
      expect(written.run).toBe('1');
      expect(written.totals).toEqual({
        comments: total,
        foldedSites: 1,
        foldedConcerns: 2,
        foldedRemoved: 1,
      });
    } finally {
      writeFileSync(join(ROOT, 'benchmarks', 'martian-fold-flags-agent-fold.json'), before);
    }
  });
});
