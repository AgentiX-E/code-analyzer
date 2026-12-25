/**
 * **As a researcher, I read the paid context-projection arm's verdict from the committed records, and the product's
 * switch stays off unless it is asked for.** (R-268, §300/§301 — registered as #124)
 *
 * The unit suite drives the pure contract and the engine's prompt with a recording provider. This case does what a
 * reader does: it runs `martian-context-projection-verdict.mjs --check` over the committed baseline, projected-arm and
 * harness records, re-derives the verdict byte for byte into a scratch file, and checks that a tampered baseline, arm
 * or verdict is refused. Then it confirms the product-side boundary: the shipped `LLMReviewEngine` with no option
 * leaves the prompt unchanged, and only `contextProjection: true` projects the long unchanged run and records a receipt.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { LLMReviewEngine } from '../../packages/intelligence/src/review/llm/llm-review-engine.js';

import type { DiffSection } from '../../packages/intelligence/src/review/llm/llm-review-engine.js';
import type {
  CompletionOptions,
  CompletionResult,
  LLMProvider,
} from '../../packages/intelligence/src/review/llm/provider.js';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-context-projection-verdict.mjs');
const BASELINE = join(ROOT, 'benchmarks', 'martian-field-defect-shapes.json');
const ARM = join(ROOT, 'benchmarks', 'martian-field-context-projection.json');
const HARNESS = join(ROOT, 'benchmarks', 'martian-harness-context-projection.json');
const RECORD = join(ROOT, 'benchmarks', 'martian-context-projection-verdict.json');

function run(args: readonly string[]): { stdout: string; stderr: string; status: number } {
  try {
    const stdout = execFileSync('node', [CLI, ...args], {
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

describe('the context-projection arm is read as inconclusive from the committed records', () => {
  it('checks the committed verdict and names the band the projected arm landed in', () => {
    const { stdout, status } = run(['--check']);
    expect(status).toBe(0);
    expect(stdout.trim()).toBe(
      'MARTIAN-CONTEXT-PROJECTION-VERDICT ok: inconclusive at F1 0.3005 against 0.3103, saved 47177 bytes (11798 tokens)',
    );
  });

  it('re-derives the verdict byte for byte from the baseline, arm and harness records', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ctx-projection-e2e-'));
    const fresh = join(dir, 'verdict.json');
    const { status } = run([
      '--baseline',
      BASELINE,
      '--arm',
      ARM,
      '--harness',
      HARNESS,
      '--json',
      fresh,
    ]);
    expect(status).toBe(0);
    expect(readFileSync(fresh, 'utf8')).toBe(readFileSync(RECORD, 'utf8'));

    const record = JSON.parse(readFileSync(RECORD, 'utf8')) as {
      version: string;
      device: { baseline: string; candidate: string };
      decision: { verdict: string; reasons: string[]; next: string };
      arms: { shipped: { f1: number }; projected: { f1: number } };
      projection: {
        calls: number;
        projected: number;
        fallback: number;
        savedBytes: number;
        savedTokens: number;
      };
      table: { acceptF1: number; rejectF1: number };
    };
    expect(record.version).toBe('martian-context-projection-verdict-v1');
    expect(record.device).toEqual({ baseline: 'off', candidate: 'on' });
    expect(record.decision.verdict).toBe('inconclusive');
    expect(record.decision.reasons[0]).toContain('0.3005 sits between the rejection line 0.2965');
    expect(record.decision.next).toContain('no promotion');
    expect(record.arms.shipped.f1).toBe(0.3103);
    expect(record.arms.projected.f1).toBe(0.3005);
    expect(record.projection).toMatchObject({
      calls: 50,
      projected: 47,
      fallback: 3,
      savedBytes: 47177,
      savedTokens: 11798,
    });
  });

  it('refuses a tampered baseline, arm or verdict instead of reading the moved number', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ctx-projection-tamper-'));
    const baseline = JSON.parse(readFileSync(BASELINE, 'utf8')) as Record<string, unknown>;
    (baseline['configuration'] as Record<string, unknown>)['contextProjection'] = 'on';
    const badBaseline = join(dir, 'baseline.json');
    writeFileSync(badBaseline, JSON.stringify(baseline));
    const one = run([
      '--baseline',
      badBaseline,
      '--arm',
      ARM,
      '--harness',
      HARNESS,
      '--json',
      join(dir, 'x.json'),
    ]);
    expect(one.status).toBe(1);
    expect(one.stderr).toContain('the baseline record ran contextProjection: "on", not off');

    const arm = JSON.parse(readFileSync(ARM, 'utf8')) as Record<string, unknown>;
    (arm['configuration'] as Record<string, unknown>)['contextProjection'] = 'off';
    const badArm = join(dir, 'arm.json');
    writeFileSync(badArm, JSON.stringify(arm));
    const two = run([
      '--baseline',
      BASELINE,
      '--arm',
      badArm,
      '--harness',
      HARNESS,
      '--json',
      join(dir, 'y.json'),
    ]);
    expect(two.status).toBe(1);
    expect(two.stderr).toContain('the arm record did not record contextProjection: on');

    const moved = readFileSync(RECORD, 'utf8').replace('"savedBytes": 47177', '"savedBytes": 1');
    const badRecord = join(dir, 'verdict.json');
    writeFileSync(badRecord, moved);
    const three = run([
      '--baseline',
      BASELINE,
      '--arm',
      ARM,
      '--harness',
      HARNESS,
      '--json',
      badRecord,
      '--check',
    ]);
    expect(three.status).toBe(1);
    expect(three.stderr).toContain('is not what the paired records derive');
  });

  it('keeps the reviewer prompt byte-identical unless the switch is asked for, and projects when it is', async () => {
    const diff = [
      'diff --git a/src/retry.py b/src/retry.py',
      '@@ -10,10 +10,11 @@ def retry():',
      '     retry_context_line_zero = current_attempt * backoff_seconds',
      '     retry_context_line_one = retry_context_line_zero % retry_budget',
      '     retry_context_line_two = retry_context_line_one + jitter_window',
      '-    old_call()',
      '+    new_call()',
      '     retry_context_line_three = retry_context_line_two + base_delay',
      '     retry_context_line_four = retry_context_line_three * retry_multiplier',
      '     retry_context_line_five = retry_context_line_four + retry_timeout',
    ].join('\n');
    const section: DiffSection = { path: 'src/retry.py', diffText: diff };

    class RecordingProvider implements LLMProvider {
      readonly name = 'recording';
      readonly model = 'recording';
      readonly prompts: string[] = [];
      async complete(prompt: string, _options?: CompletionOptions): Promise<CompletionResult> {
        this.prompts.push(prompt);
        return {
          content: '{"findings": []}',
          model: this.model,
          usage: { promptTokens: 10, completionTokens: 1, totalTokens: 11 },
          createdAt: '2026-12-15T00:00:00.000Z',
          finishReason: 'stop',
        };
      }
      async completeWithTools(
        prompt: string,
        _tools: unknown[],
        options?: CompletionOptions,
      ): Promise<CompletionResult> {
        return this.complete(prompt, options);
      }
      async healthCheck(): Promise<boolean> {
        return true;
      }
    }

    const offProvider = new RecordingProvider();
    const off = new LLMReviewEngine(offProvider);
    await off.reviewPullRequest([section]);
    expect(off.lastProjection).toBeNull();
    for (const prompt of offProvider.prompts) {
      expect(prompt).not.toContain('unchanged context lines omitted');
      expect(prompt).toContain('retry_context_line_zero');
    }

    const onProvider = new RecordingProvider();
    const on = new LLMReviewEngine(onProvider, { contextProjection: true });
    await on.reviewPullRequest([section]);
    expect(on.lastProjection?.outcome).toBe('projected');
    expect(on.lastProjection?.savedBytes).toBeGreaterThan(0);
    for (const prompt of onProvider.prompts) {
      expect(prompt).toContain(
        '... [2 unchanged context lines omitted; next new-file line is 12] ...',
      );
      expect(prompt).toContain('+    new_call()');
      expect(prompt).not.toContain('retry_context_line_zero');
    }
  });
});
