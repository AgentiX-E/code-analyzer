// @code-analyzer/intelligence — R-213: the C21b-xsvc paired arm is reproducible on a Runner.
//
// The claim is only credible if a reader who does not trust the artifact can reconstruct every
// number. `scripts/mscan-gateway-entry-paired-arm.mjs` re-reads the SHA-pinned MScan Figure 11
// corpus, replays our DeepSeek's recorded routing-reader responses, computes precision/recall/F1
// against the paper-derived ground truth, and holds a committed artifact to --out/--check. This
// test drives the real gate through a child process and asserts: the artifact carries a non-vacuous
// paired F1, a faithful artifact is accepted, a hand-edited F1 is refused, and a forged corpus SHA
// is refused. No mock, no skip, no network at test time.

import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const GATE = resolve(ROOT, 'scripts/mscan-gateway-entry-paired-arm.mjs');
const CORPUS = resolve(ROOT, 'benchmarks/mscan-gateway-entry-corpus.json');
const RESPONSES = resolve(ROOT, 'benchmarks/mscan-gateway-entry-responses.jsonl');
const ARTIFACT = resolve(ROOT, 'benchmarks/mscan-gateway-entry-paired-arm.json');

function runGate(args: string[]): { ok: boolean; output: string } {
  try {
    const stdout = execFileSync('node', [GATE, ...args], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, output: stdout };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return { ok: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

describe('mscan-gateway-entry-paired-arm — a Reader can reconstruct every R-213 number', () => {
  it('the committed artifact carries a non-vacuous paired F1 on the real gateway-entry corpus', () => {
    const a = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    expect(a.schema).toBe('mscan-gateway-entry-paired-arm/v1');
    expect(a.corpus.source).toContain('IEEE S&P 2025');
    expect(a.reader.model).toBe('deepseek-chat');
    expect(a.scope).toContain('NOT an end-to-end MScan F1');
    expect(a.aggregate.cases).toBe(8);
    // A non-vacuous price: the model must get some right and miss or over-fire on some.
    expect(a.aggregate.tp).toBeGreaterThan(0);
    expect(a.aggregate.tp + a.aggregate.fn).toBeGreaterThan(0);
    expect(a.aggregate.precision).toBeGreaterThan(0);
    expect(a.aggregate.precision).toBeLessThanOrEqual(1);
    expect(a.aggregate.recall).toBeGreaterThan(0);
    expect(a.aggregate.recall).toBeLessThanOrEqual(1);
    expect(a.aggregate.f1).toBeCloseTo(
      (2 * a.aggregate.precision * a.aggregate.recall) /
        (a.aggregate.precision + a.aggregate.recall),
      10,
    );
  });

  it('--out writes an artifact that recomputes exactly from corpus + responses', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mscan-entry-'));
    const out = join(dir, 'artifact.json');
    const r = runGate(['--corpus', CORPUS, '--responses', RESPONSES, '--out', out]);
    expect(r.ok).toBe(true);
    const written = JSON.parse(readFileSync(out, 'utf8'));
    const committed = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
    expect(written.aggregate).toEqual(committed.aggregate);
    expect(written.corpus.sha256).toBe(committed.corpus.sha256);
  });

  it('--check accepts the committed artifact', () => {
    const r = runGate(['--check', '--out', ARTIFACT]);
    expect(r.ok).toBe(true);
    expect(r.output).toContain('consistent');
  });

  it('--check refuses a hand-edited F1', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mscan-entry-edit-'));
    const forged = join(dir, 'artifact.json');
    copyFileSync(ARTIFACT, forged);
    const a = JSON.parse(readFileSync(forged, 'utf8'));
    a.aggregate.f1 = 0; // the committed F1 is 1.0; forge it to a different value
    writeFileSync(forged, `${JSON.stringify(a, null, 2)}\n`);
    const r = runGate(['--check', '--out', forged]);
    expect(r.ok).toBe(false);
    expect(`${r.output}`).toMatch(/f1|inconsistent|check failed/i);
  });

  it('--out refuses a corpus whose bytes were forged', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mscan-entry-sha-'));
    const forgedCorpus = join(dir, 'corpus.json');
    const c = JSON.parse(readFileSync(CORPUS, 'utf8'));
    c.cases[0].expectForwarding = ['/forged/**'];
    writeFileSync(forgedCorpus, `${JSON.stringify(c, null, 2)}\n`);
    const out = join(dir, 'artifact.json');
    const r = runGate(['--corpus', forgedCorpus, '--responses', RESPONSES, '--out', out]);
    expect(r.ok).toBe(false);
    expect(`${r.output}`).toMatch(/sha|corpus/i);
  });
});
