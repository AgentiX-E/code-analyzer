// **The second competitor's report is structured, and the parser is still a device that gets a test.**
//
// `open-code-review` prints prose, so `ocr-arm.mjs` carries three regular expressions and a declared count. **PR-Agent
// (Qodo)** has a documented machine-readable mode - `pr-agent --diff-file <patch> --json-output <file> review` in a
// directory with no working tree - and its JSON is the structured review the judge needs: `review.key_issues_to_review[]`
// with `relevant_file`, `issue_header`, `issue_content`, `start_line`, `end_line`, beside `usage` and `coverage`.
//
// **What a parser can still lose.** An entry with no usable file or no text is dropped rather than invented, the raw list
// length is returned beside the recovered findings, and a JSON document with no `review` object is a refusal rather than
// an empty review - **zero findings and a broken response read the same if the parser cannot tell them apart**, which is
// the discrepancy the OCR arm's declared count already exists to expose.
//
// **The invocation is tested without a model.** The command runner is injectable for the same reason `ocr-arm.mjs`'s is:
// the assertions are about the arguments, the working directory (no `.git`, so PR-Agent stays in patch-only mode), and
// the four environment variables that name our endpoint and model - none of which a real request is needed to check.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  modelIdFor,
  parsePrAgentReview,
  reviewDiff,
  selfCheckPrAgent,
} from '../../../scripts/lib/pr-agent-arm.mjs';

/** One `--json-output` document, shaped as PR-Agent 0.50.0 writes it (smoke run kept in `/tmp/out3.json`). */
const PAYLOAD = {
  review: {
    security_concerns: 'No',
    relevant_tests: 'No',
    'estimated_effort_to_review_[1-5]': '2',
    key_issues_to_review: [
      {
        relevant_file: 'src/a.ts\n',
        issue_header: 'Potential null dereference\n',
        issue_content: 'value may be undefined and is dereferenced without a guard.\n',
        start_line: 10,
        end_line: 12,
      },
      {
        relevant_file: 'src/b.ts',
        issue_header: 'Unbounded interval\n',
        issue_content: 'The interval is never cleared on unmount.',
        start_line: '7',
        end_line: null,
      },
    ],
    score: '7',
  },
  usage: { prompt_tokens: 120, completion_tokens: 60, total_tokens: 180 },
  coverage: { files_not_reviewed: ['src/c.ts'], files_partially_reviewed: [] },
};

describe('the structured review is read whole', () => {
  it('recovers every key issue, its file, its range and its prose', () => {
    const parsed = parsePrAgentReview(PAYLOAD);
    if (parsed.ok !== true) throw new Error('the fixture review did not parse');
    expect(parsed.declaredCount).toBe(2);
    expect(parsed.dropped).toBe(0);
    expect(parsed.findings).toHaveLength(2);
    const [first, second] = parsed.findings;
    expect(first?.path).toBe('src/a.ts');
    expect(first?.startLine).toBe(10);
    expect(first?.endLine).toBe(12);
    expect(first?.body).toBe(
      'Potential null dereference\n\nvalue may be undefined and is dereferenced without a guard.',
    );
    // The header is the candidate statement the judge reads: first line of the body, so the shared mapping in
    // `run-martian-competitor.mjs` feeds both reviewers the same shape.
    expect(first?.body.split('\n')[0]).toBe('Potential null dereference');
    expect([first?.category, first?.severity]).toEqual([null, null]);
    // A YAML string sits beside an integer field in the same document, so both forms are read.
    expect(second?.startLine).toBe(7);
    expect(second?.endLine).toBeNull();
  });

  it('sums the token usage and coverage the tool reports', () => {
    const parsed = parsePrAgentReview(PAYLOAD);
    if (parsed.ok !== true) throw new Error('the fixture review did not parse');
    expect(parsed.usage).toEqual({ promptTokens: 120, completionTokens: 60, totalTokens: 180 });
    expect(parsed.coverage).toEqual({ filesNotReviewed: 1, filesPartiallyReviewed: 0 });
  });

  it('derives total tokens from the two halves when the total is absent', () => {
    const parsed = parsePrAgentReview({
      review: { key_issues_to_review: [] },
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });
    if (parsed.ok !== true) throw new Error('the fixture review did not parse');
    expect(parsed.usage).toEqual({ promptTokens: 10, completionTokens: 5, totalTokens: 15 });
  });

  it('reports null usage rather than a zero when the document carries none', () => {
    const parsed = parsePrAgentReview({ review: { key_issues_to_review: [] } });
    if (parsed.ok !== true) throw new Error('the fixture review did not parse');
    expect(parsed.usage).toBeNull();
    expect(parsed.coverage).toBeNull();
  });

  it('reads an empty or null issue list as zero findings, not as a missing list', () => {
    for (const list of [[], null]) {
      const parsed = parsePrAgentReview({ review: { key_issues_to_review: list } });
      if (parsed.ok !== true) throw new Error('the fixture review did not parse');
      expect(parsed.declaredCount).toBe(0);
      expect(parsed.findings).toEqual([]);
      expect(parsed.dropped).toBe(0);
    }
  });

  it('reports a null count when the key issues list is absent, rather than a zero', () => {
    const parsed = parsePrAgentReview({ review: { security_concerns: 'No' } });
    if (parsed.ok !== true) throw new Error('the fixture review did not parse');
    expect(parsed.declaredCount).toBeNull();
    expect(parsed.findings).toEqual([]);
  });

  it('drops an entry with no file or no text and counts what it dropped', () => {
    const parsed = parsePrAgentReview({
      review: {
        key_issues_to_review: [
          { relevant_file: '', issue_header: 'x', issue_content: 'y' },
          { relevant_file: 'a.ts', issue_header: '  ', issue_content: '' },
          { relevant_file: 'good.ts', issue_header: 'kept', issue_content: 'body' },
        ],
      },
    });
    if (parsed.ok !== true) throw new Error('the fixture review did not parse');
    expect(parsed.declaredCount).toBe(3);
    expect(parsed.findings).toHaveLength(1);
    expect(parsed.findings[0]?.path).toBe('good.ts');
    expect(parsed.dropped).toBe(2);
  });

  it('falls back to the end line when the start line is unusable, and to null when neither is', () => {
    const parsed = parsePrAgentReview({
      review: {
        key_issues_to_review: [
          {
            relevant_file: 'a.ts',
            issue_header: 'h',
            issue_content: 'c',
            start_line: 'x',
            end_line: 4,
          },
          {
            relevant_file: 'b.ts',
            issue_header: 'h',
            issue_content: 'c',
            start_line: null,
            end_line: 0,
          },
        ],
      },
    });
    if (parsed.ok !== true) throw new Error('the fixture review did not parse');
    expect(parsed.findings[0]?.startLine).toBe(4);
    expect(parsed.findings[0]?.endLine).toBe(4);
    expect(parsed.findings[1]?.startLine).toBeNull();
    expect(parsed.findings[1]?.endLine).toBeNull();
  });

  it('refuses a document with no review object instead of reading it as an empty review', () => {
    for (const payload of [{}, null, { review: null }, { review: [] }, { usage: PAYLOAD.usage }]) {
      const parsed = parsePrAgentReview(payload);
      expect(parsed.ok).toBe(false);
      if (parsed.ok === false) expect(parsed.reason).toContain('review');
    }
  });
});

describe('the model name reaches LiteLLM with the provider LiteLLM expects', () => {
  it('prefixes a bare model with deepseek and preserves a provider already given', () => {
    expect(modelIdFor('deepseek-chat')).toBe('deepseek/deepseek-chat');
    expect(modelIdFor('deepseek/deepseek-chat')).toBe('deepseek/deepseek-chat');
    expect(modelIdFor('openai/gpt-x')).toBe('openai/gpt-x');
    expect(modelIdFor('')).toBe('deepseek/deepseek-chat');
  });
});

/** A `run` that records the call and writes the JSON file PR-Agent would have written. */
function fakeRun(
  payload: unknown = PAYLOAD,
  options: { write?: boolean; raw?: string; fail?: Error } = {},
) {
  const calls: Array<{
    file: string;
    args: readonly string[];
    cwd?: string;
    env?: Record<string, string>;
    diffAtCall?: string;
  }> = [];
  const run = (
    file: string,
    args: readonly string[],
    runOptions: { cwd?: string; env?: Record<string, string> },
  ): string => {
    const diffPath = args[args.indexOf('--diff-file') + 1] ?? '';
    const outPath = args[args.indexOf('--json-output') + 1] ?? '';
    calls.push({
      file,
      args: [...args],
      cwd: runOptions.cwd,
      env: runOptions.env,
      diffAtCall: readFileSync(diffPath, 'utf8'),
    });
    if (options.fail) throw options.fail;
    if (options.write !== false) {
      writeFileSync(outPath, options.raw ?? JSON.stringify(payload));
    }
    return 'review printed';
  };
  return { calls, run };
}

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pr-agent-arm-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('one diff is reviewed through the documented plain-diff mode', () => {
  it('runs pr-agent on the diff file, with our endpoint and model, inside a directory with no repository', () => {
    const { calls, run } = fakeRun();
    const outcome = reviewDiff({
      diff: 'diff --git a/a.ts b/a.ts\n',
      endpoint: 'https://api.deepseek.com/v1',
      key: 'secret-key',
      model: 'deepseek-chat',
      run,
    });
    expect(outcome.ok).toBe(true);
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.file).toBe('pr-agent');
    expect(call?.args).toEqual([
      '--diff-file',
      expect.any(String),
      '--json-output',
      expect.any(String),
      'review',
    ]);
    // **The diff is there before the tool reads it**, and the directory it runs in is a fresh temp directory with no
    // `.git`: PR-Agent's `PlainDiffGitProvider` reads the working tree for head/base reconstruction only when it finds
    // a repository, so this is what makes the route patch-only on every machine.
    expect(call?.diffAtCall).toBe('diff --git a/a.ts b/a.ts\n');
    expect(call?.cwd).toBeDefined();
    expect(existsSync(join(call?.cwd ?? '', '.git'))).toBe(false);
    expect(call?.env?.['DEEPSEEK_API_KEY']).toBe('secret-key');
    expect(call?.env?.['DEEPSEEK_API_BASE']).toBe('https://api.deepseek.com/v1');
    expect(call?.env?.['CONFIG__MODEL']).toBe('deepseek/deepseek-chat');
    expect(call?.env?.['CONFIG__FALLBACK_MODELS']).toBe('["deepseek/deepseek-chat"]');
    if (outcome.ok !== true) throw new Error('the review did not succeed');
    expect(outcome.findings).toHaveLength(2);
    expect(outcome.usage).toEqual({ promptTokens: 120, completionTokens: 60, totalTokens: 180 });
    expect(outcome.declaredCount).toBe(2);
    expect(outcome.dropped).toBe(0);
  });

  it('copies the raw JSON review into the output directory under a digest of the diff', () => {
    const dir = tempDir();
    const { run } = fakeRun();
    const outcome = reviewDiff({
      diff: 'diff --git a/a.ts b/a.ts\n',
      key: 'k',
      model: 'deepseek-chat',
      outputDir: dir,
      run,
    });
    if (outcome.ok !== true) throw new Error('the review did not succeed');
    expect(outcome.outputFile).toBeTruthy();
    expect(existsSync(outcome.outputFile ?? '')).toBe(true);
    expect(JSON.parse(readFileSync(outcome.outputFile ?? '', 'utf8'))).toEqual(PAYLOAD);
  });

  it('refuses an empty diff before running anything', () => {
    const { calls, run } = fakeRun();
    for (const diff of ['', '   \n', null as unknown as string]) {
      const outcome = reviewDiff({
        diff,
        key: 'k',
        run,
      });
      expect(outcome.ok).toBe(false);
      if (outcome.ok === false) expect(outcome.reason).toContain('diff');
    }
    expect(calls).toHaveLength(0);
  });

  it('refuses a run that exits 0 without writing its JSON review', () => {
    const { run } = fakeRun(PAYLOAD, { write: false });
    const outcome = reviewDiff({
      diff: 'diff --git a/a.ts b/a.ts\n',
      key: 'k',
      run,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok === false) expect(outcome.reason).toContain('JSON');
  });

  it('refuses a JSON review that does not parse, naming the parse failure', () => {
    const { run } = fakeRun(PAYLOAD, { raw: '{not json' });
    const outcome = reviewDiff({
      diff: 'diff --git a/a.ts b/a.ts\n',
      key: 'k',
      run,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok === false) expect(outcome.reason).toContain('parse');
  });

  it('refuses a JSON document with no review object', () => {
    const { run } = fakeRun({ usage: { total_tokens: 1 } });
    const outcome = reviewDiff({
      diff: 'diff --git a/a.ts b/a.ts\n',
      key: 'k',
      run,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok === false) expect(outcome.reason).toContain('review');
  });

  it('carries the process’s stderr sentence and exit status when the command fails', () => {
    const failure = Object.assign(new Error('Command failed'), {
      status: 3,
      stderr: 'AuthenticationError: the model refused the key',
      stdout: '',
    });
    const { run } = fakeRun(PAYLOAD, { fail: failure });
    const outcome = reviewDiff({
      diff: 'diff --git a/a.ts b/a.ts\n',
      key: 'k',
      run,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok === false) {
      expect(outcome.reason).toContain('the model refused the key');
      expect(outcome.status).toBe(3);
    }
  });

  it('leaves no temporary working directory behind', () => {
    const { calls, run } = fakeRun();
    reviewDiff({
      diff: 'diff --git a/a.ts b/a.ts\n',
      key: 'k',
      run,
    });
    expect(existsSync(calls[0]?.cwd ?? '')).toBe(false);
  });
});

describe('the arm proves its own arithmetic without a model', () => {
  it('reports no problems', () => {
    expect(selfCheckPrAgent()).toEqual([]);
  });
});
