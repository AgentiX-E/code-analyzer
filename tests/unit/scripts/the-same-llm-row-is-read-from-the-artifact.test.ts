// The same-LLM competitor row is read from the paid artifact, not retyped out of it
//
// **A same-LLM head-to-head is two claims at once**: that both arms were judged by one judge on one row set, and that
// the competitor ran through its own CLI under the same model our reviewer used. The artifact records both, but a
// report that copies the numbers into prose leaves neither claim checkable. This file locks a readback that derives
// the committed row from the artifact, refuses an arm whose model does not match ours, and recomputes each arm's
// precision, recall and F1 from its own counts so a record that drifted from its arithmetic fails a test rather than
// printing a table.
//
// The fixture is a slice-shaped artifact (25 pull requests, both judges, a recording competitor arm with replayed and
// freshly recorded rows), not a copy of a paid run, so the cases are about the contract rather than about one number.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { assertSameLlmRow, sameLlmRowOf } from '../../../scripts/aacr-same-llm-readback.mjs';

const fixtureArtifact = (): Record<string, unknown> => ({
  measuredAt: '2026-12-22T14:00:00.000Z',
  corpus: 'Alibaba-Aone/aacr-bench (Apache-2.0, public on Hugging Face)',
  judge: {
    model: 'deepseek-chat',
    endpoint: 'https://api.deepseek.com/v1',
    prompt: 'aacr-judge-v1',
  },
  corpusSlice: { skip: 100, requested: 25 },
  prsReviewed: 25,
  configuration: {
    reviewer: { provider: 'deepseek', name: 'DeepSeek', model: 'deepseek-chat' },
    fileSemanticJudge: true,
    competitorMode: 'record',
  },
  precision: 0.4,
  recall: 0.6,
  f1: 0.48,
  truePositives: 30,
  falsePositives: 45,
  falseNegatives: 20,
  fullEmission: {
    k: 75,
    truePositives: 30,
    falsePositives: 45,
    falseNegatives: 20,
    precision: 0.4,
    recall: 0.6,
    f1: 0.48,
  },
  secondReviewer: {
    tool: 'open-code-review',
    model: 'deepseek-chat',
    endpoint: 'https://api.deepseek.com/anthropic',
    mode: 'record',
    replayed: 16,
    recorded: 9,
    coveredKeys: Array.from({ length: 25 }, (_, at) => `https://example.test/pr/${String(at)}`),
    verifiedBy: { fingerprint: 16, count: 0 },
    missing: [],
    findings: 80,
    truePositives: 24,
    falsePositives: 56,
    falseNegatives: 26,
    precision: 0.3,
    recall: 0.48,
    f1: 0.3692,
  },
  scoring: {
    fileSemantic: {
      protocol: 'file-level-semantic-v1',
      judge: 'pairwise-over-numbered-list',
      our: {
        protocol: 'file-level-semantic-v1',
        findings: 70,
        goldens: 50,
        precision: 0.42,
        recall: 0.58,
        f1: 0.4876,
      },
      competitor: {
        protocol: 'file-level-semantic-v1',
        findings: 78,
        goldens: 50,
        precision: 0.33,
        recall: 0.5,
        f1: 0.3976,
      },
      fileLevel: {
        protocol: 'file-level-semantic-v1',
        findings: 70,
        goldens: 50,
        precision: 0.44,
        recall: 0.6,
        f1: 0.5076,
      },
      fileLevelJudge: {
        protocol: 'file-level-semantic-v1',
        calls: 18,
        files: 18,
        fallbacks: 0,
        failures: [],
      },
      fileLevelDelta: { precision: 0.02, recall: 0.02, f1: 0.02 },
      fileLevelCompetitor: {
        protocol: 'file-level-semantic-v1',
        findings: 78,
        goldens: 50,
        precision: 0.35,
        recall: 0.52,
        f1: 0.4176,
      },
      fileLevelCompetitorJudge: {
        protocol: 'file-level-semantic-v1',
        calls: 20,
        files: 20,
        fallbacks: 0,
        failures: [],
      },
      degenerateReason: null,
      fileLevelCompetitorDelta: { precision: 0.09, recall: 0.08, f1: 0.09 },
    },
  },
  pairedCorpus: { pullRequests: 25, goldens: 50 },
  mcnemar: {
    comparable: true,
    verdict: 'significant at 0.05',
    oursOnly: 6,
    theirsOnly: 1,
    pValue: 0.125,
  },
  spend: { ceilingUsd: 12, costUsd: 3.2, calls: 400, failures: 0, retries: 0 },
});

const runUrl = 'https://github.com/AgentiX-E/code-analyzer/actions/runs/51075064789';
const created: string[] = [];

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('the same-LLM AACR row is read from its paid artifact', () => {
  it('carries both arms under both judges, the slice, and the same-model guard', () => {
    const row = sameLlmRowOf(fixtureArtifact(), { runUrl }) as any;
    expect(row.run).toBe(runUrl);
    expect(row.slice).toEqual({ skip: 100, requested: 25 });
    expect(row.pullRequestsReviewed).toBe(25);
    expect(row.instruments).toEqual({
      pairwise: 'aacr-judge-v1',
      fileLevel: 'file-level-semantic-v1',
      fileSemanticJudge: true,
    });
    expect(row.sameModel).toEqual({
      reviewer: 'deepseek-chat',
      competitor: 'deepseek-chat',
      judge: 'deepseek-chat',
      competitorEndpoint: 'https://api.deepseek.com/anthropic',
    });
    expect(row.arms.ours.pairwise).toEqual({
      emitted: 75,
      truePositives: 30,
      falsePositives: 45,
      falseNegatives: 20,
      precision: 0.4,
      recall: 0.6,
      f1: 0.48,
    });
    expect(row.arms.competitor.pairwise).toMatchObject({
      emitted: 80,
      truePositives: 24,
      falsePositives: 56,
      falseNegatives: 26,
      f1: 0.3692,
    });
    expect(row.arms.competitor.pairing).toMatchObject({
      mode: 'record',
      tool: 'open-code-review',
      replayed: 16,
      recorded: 9,
      covered: 25,
      verifiedBy: { fingerprint: 16, count: 0 },
    });
    expect(row.arms.ours.fileLevel.f1).toBe(0.5076);
    expect(row.arms.competitor.fileLevel.f1).toBe(0.4176);
    expect(row.paired.fileLevelCompetitorDelta).toEqual({
      precision: 0.09,
      recall: 0.08,
      f1: 0.09,
    });
    expect(row.paired.degenerateReason).toBeNull();
  });

  it('refuses an artifact that carries no competitor arm', () => {
    const artifact = fixtureArtifact();
    delete artifact['secondReviewer'];
    expect(() => sameLlmRowOf(artifact, { runUrl })).toThrow(/no competitor arm|secondReviewer/u);
  });

  it('refuses a competitor arm that was switched off rather than run', () => {
    const artifact = fixtureArtifact() as any;
    artifact.secondReviewer.mode = 'off';
    expect(() => sameLlmRowOf(artifact, { runUrl })).toThrow(/competitor arm.*off/u);
  });

  it('refuses a competitor that ran under a different model than our reviewer', () => {
    const artifact = fixtureArtifact() as any;
    artifact.secondReviewer.model = 'claude-sonnet-4';
    expect(() => sameLlmRowOf(artifact, { runUrl })).toThrow(
      /competitor ran under claude-sonnet-4.*not a same-LLM row/u,
    );
  });

  it('refuses a judge that is not the reviewer model', () => {
    const artifact = fixtureArtifact() as any;
    artifact.judge.model = 'gpt-5.2';
    expect(() => sameLlmRowOf(artifact, { runUrl })).toThrow(
      /judge is gpt-5\.2 while the reviewer is deepseek-chat/u,
    );
  });

  it('keeps a degenerate competitor file-level reading null with its reason rather than a zero', () => {
    const artifact = fixtureArtifact() as any;
    artifact.scoring.fileSemantic.fileLevelCompetitor = null;
    artifact.scoring.fileSemantic.fileLevelCompetitorJudge = null;
    artifact.scoring.fileSemantic.fileLevelCompetitorDelta = null;
    artifact.scoring.fileSemantic.degenerateReason =
      'the competitor file-level arm emitted no findings, so there is no opponent to compare against';
    const row = sameLlmRowOf(artifact, { runUrl }) as any;
    expect(row.arms.competitor.fileLevel).toBeNull();
    expect(row.paired.fileLevelCompetitorDelta).toBeNull();
    expect(row.paired.degenerateReason).toMatch(/no findings|no opponent/u);
  });

  it('recomputes both arms and the delta from the counts, and names a tampered field', () => {
    const row = sameLlmRowOf(fixtureArtifact(), { runUrl });
    expect(() => assertSameLlmRow(row)).not.toThrow();

    const ours = JSON.parse(JSON.stringify(row));
    ours.arms.ours.pairwise.f1 = 0.49;
    expect(() => assertSameLlmRow(ours)).toThrow(/ours pairwise f1/u);

    const theirs = JSON.parse(JSON.stringify(row));
    theirs.arms.competitor.pairwise.precision = 0.31;
    expect(() => assertSameLlmRow(theirs)).toThrow(/competitor pairwise precision/u);

    const delta = JSON.parse(JSON.stringify(row));
    delta.paired.fileLevelCompetitorDelta.f1 = 0.08;
    expect(() => assertSameLlmRow(delta)).toThrow(/fileLevelCompetitorDelta f1/u);
  });

  it('accepts one unit of rounding jitter in a delta and refuses two', () => {
    // The artifact computes its delta before either operand is rounded: 0.65278 - 0.44444 = 0.20833 publishes as
    // 0.2083 while the published operands subtract to 0.2084. One unit in the last place is the rounding, not drift.
    const row = sameLlmRowOf(fixtureArtifact(), { runUrl }) as any;
    const jittered = JSON.parse(JSON.stringify(row));
    jittered.paired.fileLevelCompetitorDelta.f1 = 0.0901;
    expect(() => assertSameLlmRow(jittered)).not.toThrow();
    const drifted = JSON.parse(JSON.stringify(row));
    drifted.paired.fileLevelCompetitorDelta.f1 = 0.0902;
    expect(() => assertSameLlmRow(drifted)).toThrow(/fileLevelCompetitorDelta f1/u);
  });

  it('reads the artifact out of a plain gh run download directory, one artifact subdirectory down', () => {
    const dir = mkdtempSync(join(tmpdir(), 'same-llm-download-'));
    created.push(dir);
    const nested = join(dir, 'aacr-bench-advisory-off-off-shipped-off-off');
    mkdirSync(join(nested, 'benchmarks'), { recursive: true });
    writeFileSync(join(nested, 'benchmarks', 'aacr-bench.json'), JSON.stringify(fixtureArtifact()));
    const result = spawnSync(
      process.execPath,
      ['scripts/aacr-same-llm-readback.mjs', dir, '--run-url', runUrl],
      { cwd: process.cwd(), encoding: 'utf8' },
    );
    expect(result.status).toBe(0);
    const row = JSON.parse(result.stdout);
    expect(row.run).toBe(runUrl);
    expect(row.arms.competitor.pairwise.f1).toBe(0.3692);
  });

  it('writes the committed record from a run directory and prints one summary line', () => {
    const dir = mkdtempSync(join(tmpdir(), 'same-llm-'));
    created.push(dir);
    mkdirSync(join(dir, 'benchmarks'), { recursive: true });
    writeFileSync(join(dir, 'benchmarks', 'aacr-bench.json'), JSON.stringify(fixtureArtifact()));
    const out = join(dir, 'row.json');
    const result = spawnSync(
      process.execPath,
      ['scripts/aacr-same-llm-readback.mjs', dir, '--out', out, '--run-url', runUrl],
      { cwd: process.cwd(), encoding: 'utf8' },
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/same-llm row/u);
    const written = JSON.parse(readFileSync(out, 'utf8'));
    expect(written.run).toBe(runUrl);
    expect(written.arms.ours.fileLevel.f1).toBe(0.5076);
    expect(written.arms.competitor.fileLevel.f1).toBe(0.4176);
    expect(() => assertSameLlmRow(written)).not.toThrow();
  });
});
