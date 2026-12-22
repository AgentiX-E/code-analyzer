/**
 * **As a researcher, I recompute the committed same-LLM AACR competitor row from the paid artifact in the tree, and the
 * command refuses an artifact whose arms did not run under one model.**
 *
 * The unit suite calls the readback over a slice-shaped fixture. This case runs the command a reader runs: the
 * committed 25-pull-request artifact from run 51075064789 and the committed row derived from it. It checks the three
 * outcomes that make the row trustworthy - the committed row is reproduced byte for byte from the artifact, a tampered
 * row fails arithmetic, and an artifact whose competitor arm ran under another model or was switched off is refused
 * rather than read.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { assertSameLlmRow } from '../../scripts/aacr-same-llm-readback.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'aacr-same-llm-readback.mjs');
const ARTIFACT = join(ROOT, 'benchmarks', 'aacr-same-llm-artifact-51075064789.json');
const COMMITTED = join(ROOT, 'benchmarks', 'aacr-same-llm-51075064789.json');
const RUN_URL = 'https://github.com/AgentiX-E/code-analyzer/actions/runs/51075064789';

function run(args: string[]): { stdout: string; status: number } {
  try {
    const stdout = execFileSync('node', [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8' });
    return { stdout, status: 0 };
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; status?: number };
    return {
      stdout: `${failure.stdout ?? ''}${failure.stderr ?? ''}`,
      status: failure.status ?? 1,
    };
  }
}

describe('a same-LLM competitor row is recomputed from its artifact', () => {
  it('reproduces the committed row from the paid artifact byte for byte', () => {
    const committed = readFileSync(COMMITTED, 'utf8');
    const dir = mkdtempSync(join(tmpdir(), 'same-llm-e2e-'));
    const fresh = join(dir, 'row.json');
    const { stdout, status } = run([ARTIFACT, '--out', fresh, '--run-url', RUN_URL]);
    expect(status).toBe(0);
    expect(stdout).toContain('same-llm row · 25 PR');
    expect(readFileSync(fresh, 'utf8')).toBe(committed);
  });

  it('reads one slice, two arms, one model and a non-degenerate file-level pair out of the committed row', () => {
    const row = JSON.parse(readFileSync(COMMITTED, 'utf8'));
    expect(() => assertSameLlmRow(row)).not.toThrow();
    expect(row.run).toBe(RUN_URL);
    expect(row.slice).toEqual({ skip: 100, requested: 25 });
    expect(row.pullRequestsReviewed).toBe(25);
    expect(row.sameModel).toMatchObject({
      reviewer: 'deepseek-chat',
      competitor: 'deepseek-chat',
      judge: 'deepseek-chat',
    });
    expect(row.instruments).toMatchObject({
      pairwise: 'aacr-judge-v1',
      fileLevel: 'file-level-semantic-v1',
      fileSemanticJudge: true,
    });
    // **Both arms have a file-level figure on this run.** A null or a zero would make the paired delta a subtraction
    // from nothing, which is the degenerate case the artifact's own reason field exists for.
    expect(row.paired.degenerateReason).toBeNull();
    expect(row.arms.competitor.fileLevel).not.toBeNull();
    expect(row.arms.competitor.fileLevel.f1).toBeGreaterThan(0);
    expect(row.paired.fileLevelCompetitorDelta.f1).toBeGreaterThan(0);
    // **The slice cost a fraction of its ceiling**, so the row is affordable to repeat rather than a one-off.
    expect(row.spend.totalUsd).toBeGreaterThan(0);
    expect(row.spend.totalUsd).toBeLessThan(row.spend.ceilingUsd);
  });

  it('refuses an artifact whose competitor arm ran under another model', () => {
    const artifact = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    artifact.secondReviewer.model = 'claude-sonnet-4';
    const dir = mkdtempSync(join(tmpdir(), 'same-llm-e2e-'));
    const tampered = join(dir, 'artifact.json');
    writeFileSync(tampered, JSON.stringify(artifact));
    const { stdout, status } = run([tampered]);
    expect(status).toBe(1);
    expect(stdout).toContain('not a same-LLM row');
  });

  it('refuses an artifact whose competitor arm was switched off', () => {
    const artifact = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    artifact.secondReviewer.mode = 'off';
    const dir = mkdtempSync(join(tmpdir(), 'same-llm-e2e-'));
    const tampered = join(dir, 'artifact.json');
    writeFileSync(tampered, JSON.stringify(artifact));
    const { stdout, status } = run([tampered]);
    expect(status).toBe(1);
    expect(stdout).toContain('was switched off');
  });

  it('refuses a row whose published rate drifted from its own counts', () => {
    const row = JSON.parse(readFileSync(COMMITTED, 'utf8'));
    row.arms.competitor.pairwise.f1 = 0.3601;
    expect(() => assertSameLlmRow(row)).toThrow(/competitor pairwise f1/u);
  });
});
