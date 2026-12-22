// **The second competitor's arm, run end to end on the field's own schema.**
//
// The user story: the Martian board compares this repository against reviewers whose published rows were produced with
// their vendor's model. `open-code-review` was made to review the same fifty diffs on our DeepSeek endpoint, and the
// same question still has to be asked of **PR-Agent (Qodo)** - a reviewer whose default model is not ours and whose
// interface takes a unified diff. **This test runs the whole arm a dispatch runs**: a fixture corpus in the field's
// shape, a real child process standing in for `pr-agent` (no network, no model), the real merge into
// `benchmark_data.json` and `candidates.json`, and the real artifact a reader checks the numbers against.
//
// **What it holds that a unit test of the parser cannot**:
//
// - the diff read through the GitHub API reaches the competitor's own diff file, and the review comes back through its
//   own JSON output;
// - one row's transport or model failure is one row's, and the rows already bought survive the merge;
// - the tool's name is its own (`pr-agent-deepseek`), so the OCR row and ours are never overwritten;
// - no credential is a recorded skip, not a reviewer that found nothing.

import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  parseCompetitor,
  runMartianCompetitor,
} from '../../.github/scripts/run-martian-competitor.mjs';

const FAKE_PR_AGENT = `#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const diffPath = args[args.indexOf('--diff-file') + 1];
const outPath = args[args.indexOf('--json-output') + 1];
const diff = readFileSync(diffPath, 'utf8');
if (diff.includes('FAIL_ME')) {
  process.stderr.write('AuthenticationError: the model refused the diff');
  process.exit(3);
}
const plus = diff.split('\\n').find((line) => line.startsWith('+++ b/')) ?? '+++ b/src/unknown.ts';
const file = plus.slice('+++ b/'.length).trim();
writeFileSync(outPath, JSON.stringify({
  review: {
    key_issues_to_review: [
      {
        relevant_file: file,
        issue_header: 'Null dereference in ' + file,
        issue_content: 'The value is read before its guard.',
        start_line: 4,
        end_line: 4,
      },
      {
        relevant_file: file,
        issue_header: 'Missing test for the new branch',
        issue_content: 'The new branch has no assertion.',
        start_line: 6,
        end_line: 6,
      },
    ],
  },
  usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
  coverage: { files_not_reviewed: [], files_partially_reviewed: [] },
}));
process.stdout.write('review complete\\n');
`;

const PULLS = [
  { url: 'https://github.com/acme/web/pull/1', title: 'Fix alpha', file: 'src/alpha.ts' },
  { url: 'https://github.com/acme/web/pull/2', title: 'Fix beta', file: 'src/beta.ts' },
  { url: 'https://github.com/acme/web/pull/3', title: 'Fix gamma', file: 'src/gamma.ts' },
];

const diffFor = (file: string): string =>
  [`diff --git a/${file} b/${file}`, `+++ b/${file}`, '@@ -1 +1 @@', '-old', '+new', ''].join('\n');

describe('the PR-Agent arm is bought once per corpus and merges under its own tool name', () => {
  let root: string;
  let martian: string;
  let fakeBin: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'pr-agent-arm-e2e-'));
    martian = join(root, 'martian');
    mkdirSync(join(martian, 'offline', 'golden_comments'), { recursive: true });
    mkdirSync(join(martian, 'offline', 'results', 'deepseek-chat'), { recursive: true });
    fakeBin = join(root, 'fake-pr-agent.mjs');
    writeFileSync(fakeBin, FAKE_PR_AGENT);
    chmodSync(fakeBin, 0o755);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function writeCorpus(pulls: typeof PULLS): void {
    writeFileSync(
      join(martian, 'offline', 'golden_comments', 'acme__web.json'),
      JSON.stringify(
        pulls.map((pull) => ({
          pr_title: pull.title,
          url: pull.url,
          comments: [{ path: pull.file, line: 4, comment: `golden for ${pull.file}` }],
        })),
      ),
    );
    const data: Record<string, unknown> = {};
    for (const pull of pulls) {
      data[pull.url] = {
        pr_title: pull.title,
        original_url: pull.url,
        source_repo: 'acme__web',
        golden_comments: [{ path: pull.file, line: 4, comment: `golden for ${pull.file}` }],
        reviews: [{ tool: 'greptile', pr_url: pull.url, review_comments: [] }],
      };
    }
    writeFileSync(join(martian, 'offline', 'results', 'benchmark_data.json'), JSON.stringify(data));
    writeFileSync(
      join(martian, 'offline', 'results', 'deepseek-chat', 'candidates.json'),
      JSON.stringify({
        [pulls[0]!.url]: {
          'agentix-e': [
            { text: 'our finding', path: pulls[0]!.file, line: 1, source: 'extracted' },
          ],
        },
      }),
    );
  }

  const envWith = (extra: Record<string, string> = {}) => ({
    MARTIAN_COMPETITOR: 'pr-agent',
    MARTIAN_DIR: martian,
    MARTIAN_MODEL: 'deepseek-chat',
    DEEPSEEK_API_KEY: 'dk-test',
    PR_AGENT_API_BASE: 'https://api.deepseek.com/v1',
    PR_AGENT_VERSION: '0.50.0',
    MAX_PRS: '50',
    ...extra,
  });

  it('reviews every row, records its tokens, and merges into both field files without touching theirs', async () => {
    writeCorpus(PULLS.slice(0, 2));
    const byUrl = new Map(PULLS.map((pull) => [pull.url, diffFor(pull.file)]));
    const fetched: string[] = [];
    const artifact = await runMartianCompetitor({
      env: envWith(),
      cwd: root,
      bin: fakeBin,
      fetchDiffImpl: async (url: string) => {
        fetched.push(url);
        return byUrl.get(url) ?? null;
      },
      log: () => undefined,
    });

    expect(fetched).toEqual([PULLS[0]!.url, PULLS[1]!.url]);
    expect(artifact.competitor).toBe('pr-agent');
    expect(artifact.tool).toBe('pr-agent-deepseek');
    expect(artifact.version).toBe('0.50.0');
    expect(artifact.model).toBe('deepseek-chat');
    expect(artifact.endpoint).toBe('https://api.deepseek.com/v1');
    expect(String(artifact.route)).toContain('plain-diff');
    expect(artifact.prsInGolden).toBe(2);
    expect(artifact.prsAttempted).toBe(2);
    expect(artifact.prsScored).toBe(2);
    expect(artifact.findings).toBe(4);
    expect(artifact.declaredCount).toBe(4);
    expect(artifact.dropped).toBe(0);
    expect(artifact.declaredCountAgrees).toBe(true);
    expect(artifact.tokensUsed).toBe(240);
    expect(artifact.usage).toEqual({ promptTokens: 200, completionTokens: 40, totalTokens: 240 });
    expect(artifact.failures).toEqual([]);
    expect(artifact.firstFailure).toBeNull();
    expect(artifact.skipped).toBeNull();
    expect(artifact.checkouts).toBeNull();
    expect(artifact.merge).toMatchObject({ merged: 2, prs: 2, toolsBefore: 1, toolsAfter: 2 });
    expect(artifact.candidates).toEqual({ rows: 2, tools: 2 });

    // **The artifact is on disk under both names**, so a reader of the generic path and a reader of the per-arm path
    // see one record.
    const written = JSON.parse(
      readFileSync(join(root, 'benchmarks', 'martian-competitor.json'), 'utf8'),
    );
    expect(written).toEqual(artifact);
    expect(existsSync(join(root, 'benchmarks', 'martian-competitor-pr-agent-deepseek.json'))).toBe(
      true,
    );

    // **Their file is merged rather than replaced**: the shipped review and the golden comments survive, and the arm's
    // comments sit beside them under its own tool name.
    const data = JSON.parse(
      readFileSync(join(martian, 'offline', 'results', 'benchmark_data.json'), 'utf8'),
    ) as Record<
      string,
      {
        reviews: Array<{ tool: string; review_comments: Array<Record<string, unknown>> }>;
        golden_comments: unknown[];
      }
    >;
    const first = data[PULLS[0]!.url]!;
    expect(first.reviews.map((review) => review.tool).sort()).toEqual([
      'greptile',
      'pr-agent-deepseek',
    ]);
    expect(first.golden_comments).toEqual([
      { path: 'src/alpha.ts', line: 4, comment: 'golden for src/alpha.ts' },
    ]);
    const armReview = first.reviews.find((review) => review.tool === 'pr-agent-deepseek')!;
    expect(armReview.review_comments).toHaveLength(2);
    expect(armReview.review_comments[0]).toMatchObject({
      path: 'src/alpha.ts',
      line: 4,
      body: 'Null dereference in src/alpha.ts\n\nThe value is read before its guard.',
      category: null,
      severity: null,
    });
    expect(typeof armReview.review_comments[0]?.['created_at']).toBe('string');

    // **The candidate file keeps our arm's rows and gains the competitor's**, because the judge reads the statements
    // from there under each tool name.
    const candidates = JSON.parse(
      readFileSync(join(martian, 'offline', 'results', 'deepseek-chat', 'candidates.json'), 'utf8'),
    ) as Record<string, Record<string, Array<Record<string, unknown>>>>;
    expect(Object.keys(candidates[PULLS[0]!.url]!).sort()).toEqual([
      'agentix-e',
      'pr-agent-deepseek',
    ]);
    expect(candidates[PULLS[0]!.url]!['pr-agent-deepseek']).toEqual([
      {
        text: 'Null dereference in src/alpha.ts',
        path: 'src/alpha.ts',
        line: 4,
        source: 'extracted',
      },
      {
        text: 'Missing test for the new branch',
        path: 'src/alpha.ts',
        line: 6,
        source: 'extracted',
      },
    ]);
    // **The raw JSON review is kept** under the runner's workspace, so a later run can inspect the shape it got.
    expect(readdirSync(join(root, 'benchmarks', 'pr-agent-outputs'))).toHaveLength(2);
  });

  it('isolates one row’s model failure and one row’s missing diff, keeping the rows already bought', async () => {
    writeCorpus(PULLS);
    const diffs = new Map<string, string | null>([
      [PULLS[0]!.url, diffFor(PULLS[0]!.file)],
      [PULLS[1]!.url, `${diffFor(PULLS[1]!.file)}\n// FAIL_ME\n`],
      [PULLS[2]!.url, null],
    ]);
    const artifact = await runMartianCompetitor({
      env: envWith(),
      cwd: root,
      bin: fakeBin,
      fetchDiffImpl: async (url: string) => diffs.get(url) ?? null,
      log: () => undefined,
    });

    expect(artifact.prsScored).toBe(1);
    // **Attempted counts the rows the arm tried to review**, which includes the row whose diff was read and whose
    // model then refused; a row with no diff never reached a reviewer.
    expect(artifact.prsAttempted).toBe(2);
    expect(artifact.findings).toBe(2);
    expect(artifact.failures).toHaveLength(2);
    const failed = artifact.failures as Array<{ url: string; reason: string }>;
    expect(failed.find((entry) => entry.url === PULLS[1]!.url)?.reason).toContain(
      'the model refused the diff',
    );
    expect(failed.find((entry) => entry.url === PULLS[2]!.url)?.reason).toContain('diff');
    expect((artifact.firstFailure as { url: string }).url).toBe(PULLS[1]!.url);
    expect(artifact.skipped).toBeNull();

    const data = JSON.parse(
      readFileSync(join(martian, 'offline', 'results', 'benchmark_data.json'), 'utf8'),
    ) as Record<string, { reviews: Array<{ tool: string }> }>;
    expect(data[PULLS[0]!.url]!.reviews.some((review) => review.tool === 'pr-agent-deepseek')).toBe(
      true,
    );
    expect(data[PULLS[1]!.url]!.reviews.some((review) => review.tool === 'pr-agent-deepseek')).toBe(
      false,
    );
  });

  it('records a missing credential as a skip and never calls the reviewer', async () => {
    writeCorpus(PULLS.slice(0, 1));
    let called = 0;
    const artifact = await runMartianCompetitor({
      env: envWith({ DEEPSEEK_API_KEY: '' }),
      cwd: root,
      bin: fakeBin,
      fetchDiffImpl: async () => {
        called += 1;
        return null;
      },
      log: () => undefined,
    });
    expect(called).toBe(0);
    expect(artifact.skipped).toEqual({
      reason: 'no competitor credential is configured (PR_AGENT_API_KEY or DEEPSEEK_API_KEY)',
    });
    expect(artifact.prsScored).toBe(0);
    expect(artifact.failures).toEqual([]);
  });

  it('refuses a competitor name it cannot run rather than defaulting to the other arm', async () => {
    await expect(
      runMartianCompetitor({
        env: envWith({ MARTIAN_COMPETITOR: 'not-a-reviewer' }),
        cwd: root,
        fetchDiffImpl: async () => null,
        log: () => undefined,
      }),
    ).rejects.toThrow(/not-a-reviewer/);
  });

  it('keeps the first competitor as the default when no name is set', () => {
    expect(parseCompetitor(undefined)).toEqual({ ok: true, name: 'open-code-review' });
    expect(parseCompetitor('')).toEqual({ ok: true, name: 'open-code-review' });
    expect(parseCompetitor('pr-agent')).toEqual({ ok: true, name: 'pr-agent' });
    expect(parseCompetitor('nope').ok).toBe(false);
  });
});
