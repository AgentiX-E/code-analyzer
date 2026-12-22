import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  HostContractError,
  createCodeAnalyzerProvider,
  createReferenceProvider,
  hostDecisionOf,
  stableJson,
  validateHostContract,
} from '../index.js';

import type {
  HostIndexRequest,
  HostIndexResult,
  HostLocalizeResult,
  HostReviewResult,
} from '../index.js';

const temporaryRoots: string[] = [];

function temporaryDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  temporaryRoots.push(directory);
  return directory;
}

afterEach(() => {
  while (temporaryRoots.length > 0) {
    const directory = temporaryRoots.pop();
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

const SERVICE_SOURCE = [
  'export function computeTotal(items: number[]): number {',
  '  return items.reduce((sum, item) => sum + item, 0);',
  '}',
  '',
  'export function crashHere(items: number[]): number {',
  '  return computeTotal(items) + missingValue;',
  '}',
].join('\n');

const VULNERABLE_DIFF = [
  'diff --git a/src/vulnerable.ts b/src/vulnerable.ts',
  'new file mode 100644',
  'index 0000000..1111111',
  '--- /dev/null',
  '+++ b/src/vulnerable.ts',
  '@@ -0,0 +1,3 @@',
  '+export function run(input: string): unknown {',
  '+  return eval(input);',
  '+}',
].join('\n');

describe('the engine provider maps review, localization and index into the published shape', () => {
  it('reviews a diff with a real critical finding, maps the decision and is deterministic', async () => {
    const provider = createCodeAnalyzerProvider({ root: null, env: {} });
    const request = {
      repository: 'acme/widgets',
      prNumber: 12,
      title: 'Add dynamic evaluation',
      commit: '1111111111111111111111111111111111111111',
      diff: VULNERABLE_DIFF,
      files: [
        {
          path: 'src/vulnerable.ts',
          text: 'export function run(input: string): unknown {\n  return eval(input);\n}\n',
        },
      ],
    };
    const first = await provider.reviewPullRequest(request);
    const second = await provider.reviewPullRequest(request);

    expect(validateHostContract('reviewRequest', request)).toEqual({ ok: true, errors: [] });
    expect(validateHostContract('reviewResult', first)).toEqual({ ok: true, errors: [] });
    expect(first.provider).toBe('code-analyzer');
    expect(first.upstream).toMatch(/^code-analyzer@/u);
    expect(first.repository).toBe('acme/widgets');
    expect(first.prNumber).toBe(12);
    expect(first.decision).toBe('request-changes');
    expect(first.summary.mergeRecommendation).toBe('block');
    expect(first.summary.filesReviewed).toBe(1);
    expect(first.summary.critical).toBeGreaterThanOrEqual(1);
    expect(first.summary.findings).toBe(first.comments.length);
    expect(first.degraded).toBe(true);
    expect(first.reviewId).toMatch(/^review-[0-9a-f]{16}$/u);
    expect(second.reviewId).toBe(first.reviewId);
    expect(second.comments).toEqual(first.comments);

    const critical = first.comments.find((comment) => comment.rule === 'sec-eval');
    expect(critical).toBeDefined();
    expect(critical?.file).toBe('src/vulnerable.ts');
    expect(critical?.line).toBe(2);
    expect(critical?.severity).toBe('critical');
    expect(critical?.message).toContain('Dynamic Code Execution');
    expect(critical?.excerpt).toContain('eval(input)');
    expect(Object.keys(critical ?? {}).sort()).toEqual([
      'excerpt',
      'file',
      'line',
      'message',
      'rule',
      'severity',
    ]);
  });

  it('reviews files without a diff and produces a different reviewId when the content changes', async () => {
    const provider = createCodeAnalyzerProvider({ root: null, env: {} });
    const clean = await provider.reviewPullRequest({
      repository: 'acme/widgets',
      files: [{ path: 'src/clean.ts', text: "const answer = 'ok';\n" }],
    });
    const risky = await provider.reviewPullRequest({
      repository: 'acme/widgets',
      files: [{ path: 'src/clean.ts', text: 'const answer = eval("1");\n' }],
    });
    expect(clean.decision).toBe('approve');
    expect(clean.comments).toEqual([]);
    expect(clean.summary.mergeRecommendation).toBe('approve');
    expect(risky.comments.length).toBeGreaterThanOrEqual(1);
    expect(risky.reviewId).not.toBe(clean.reviewId);
    expect(validateHostContract('reviewResult', clean).ok).toBe(true);
    expect(validateHostContract('reviewResult', risky).ok).toBe(true);
  });

  it('indexes files into symbols, resolved imports and edges with an order-insensitive digest', async () => {
    const provider = createCodeAnalyzerProvider({ root: null, env: {} });
    const files = [
      {
        path: 'src/util.ts',
        text: 'export function add(a: number, b: number): number {\n  return a + b;\n}\n',
      },
      {
        path: 'src/main.ts',
        text: "import { add } from './util.js';\nexport function start(): number {\n  return add(1, 2);\n}\n",
      },
      {
        path: 'app/worker.py',
        text: 'def retry_job(queue):\n    return queue.pop()\n',
      },
      {
        path: 'src/Order.java',
        text: 'package com.acme;\n\npublic class Order {\n  public int total() {\n    return 1;\n  }\n}\n',
      },
    ];
    const request: HostIndexRequest = {
      repository: 'acme/widgets',
      commit: '2222222222222222222222222222222222222222',
      files,
    };
    const result = await provider.indexRepository(request);
    const reversed = await provider.indexRepository({ ...request, files: [...files].reverse() });

    expect(validateHostContract('indexRequest', request)).toEqual({ ok: true, errors: [] });
    expect(validateHostContract('indexResult', result)).toEqual({ ok: true, errors: [] });
    expect(result.provider).toBe('code-analyzer');
    expect(result.degraded).toBe(true);
    expect(result.files.map((file) => file.path)).toEqual([
      'app/worker.py',
      'src/Order.java',
      'src/main.ts',
      'src/util.ts',
    ]);
    expect(result.digest).toMatch(/^[0-9a-f]{64}$/u);
    expect(reversed.digest).toBe(result.digest);
    expect(reversed).toEqual(result);

    const util = result.files.find((file) => file.path === 'src/util.ts');
    expect(util?.symbols.map((symbol) => symbol.name)).toContain('add');
    const main = result.files.find((file) => file.path === 'src/main.ts');
    expect(main?.imports).toEqual([
      { specifier: './util.js', line: 1, target: 'src/util.ts', why: 'resolved' },
    ]);
    expect(result.edges).toEqual([{ from: 'src/main.ts', to: 'src/util.ts' }]);
    const python = result.files.find((file) => file.path === 'app/worker.py');
    expect(python?.symbols.map((symbol) => symbol.name)).toContain('retry_job');
    const java = result.files.find((file) => file.path === 'src/Order.java');
    expect(java?.symbols.length).toBeGreaterThanOrEqual(1);

    const changed = await provider.indexRepository({
      ...request,
      files: files.map((file) =>
        file.path === 'src/util.ts' ? { ...file, text: `${file.text}export const x = 1;\n` } : file,
      ),
    });
    expect(changed.digest).not.toBe(result.digest);
  });

  it('localizes a TypeScript frame to file, line and enclosing symbol with related tests', async () => {
    const provider = createCodeAnalyzerProvider({ root: null, env: {} });
    const files = [
      { path: 'src/service.ts', text: SERVICE_SOURCE },
      {
        path: 'tests/service.test.ts',
        text: "import { crashHere } from '../src/service.js';\nvoid crashHere;\n",
      },
      { path: 'src/unrelated.ts', text: 'export const unrelated = true;\n' },
    ];
    const result: HostLocalizeResult = await provider.localizeFault({
      repository: 'acme/widgets',
      service: 'checkout',
      symptom: 'TypeError: cannot read missingValue',
      stackFrame: 'TypeError: boom\n    at crashHere (src/service.ts:6:12)',
      files,
    });

    expect(validateHostContract('localizeResult', result)).toEqual({ ok: true, errors: [] });
    expect(result.provider).toBe('code-analyzer');
    expect(result.service).toBe('checkout');
    expect(result.symptom).toBe('TypeError: cannot read missingValue');
    expect(result.file).toBe('src/service.ts');
    expect(result.line).toBe(6);
    expect(result.symbol).toBe('crashHere');
    expect(result.confidence).toBeCloseTo(0.95, 5);
    expect(result.reason).toContain('src/service.ts:6');
    expect(result.reason).toContain('crashHere');
    expect(result.relatedTests).toEqual(['tests/service.test.ts']);
    expect(result.degraded).toBe(true);
  });

  it('localizes a Python frame and falls back to symptom tokens when the frame file is absent', async () => {
    const provider = createCodeAnalyzerProvider({ root: null, env: {} });
    const files = [
      { path: 'app/worker.py', text: 'def retry_job(queue):\n    return queue.pop()\n' },
      { path: 'src/service.ts', text: SERVICE_SOURCE },
      { path: 'tests/test_worker.py', text: 'from app.worker import retry_job\n' },
    ];
    const pythonFrame = await provider.localizeFault({
      repository: 'acme/widgets',
      stackFrame:
        'Traceback (most recent call last):\n  File "/srv/app/worker.py", line 2, in retry_job\nKeyError: 1',
      files,
    });
    expect(pythonFrame.file).toBe('app/worker.py');
    expect(pythonFrame.line).toBe(2);
    expect(pythonFrame.symbol).toBe('retry_job');
    expect(pythonFrame.confidence).toBeGreaterThanOrEqual(0.85);
    expect(pythonFrame.relatedTests).toEqual(['tests/test_worker.py']);
    expect(validateHostContract('localizeResult', pythonFrame).ok).toBe(true);

    const withoutFrame = await provider.localizeFault({
      repository: 'acme/widgets',
      symptom: 'missingValue',
      files,
    });
    expect(withoutFrame.file).toBe('src/service.ts');
    expect(withoutFrame.line).toBe(6);
    expect(withoutFrame.symbol).toBe('crashHere');
    expect(withoutFrame.confidence).toBeCloseTo(0.35, 5);
    expect(withoutFrame.reason).toContain('symptom tokens matched src/service.ts');

    const missingFrameFile = await provider.localizeFault({
      repository: 'acme/widgets',
      stackFrame: 'at crashHere (src/absent.ts:6:1)',
      symptom: 'missingValue',
      files,
    });
    expect(missingFrameFile.file).toBe('src/service.ts');
    expect(missingFrameFile.confidence).toBeCloseTo(0.35, 5);
    expect(missingFrameFile.reason).toContain('src/absent.ts is not in the repository');

    const unresolved = await provider.localizeFault({
      repository: 'acme/widgets',
      symptom: 'zzzzunmatchedtoken',
      files,
    });
    expect(unresolved.file).toBeNull();
    expect(unresolved.line).toBeNull();
    expect(unresolved.symbol).toBeNull();
    expect(unresolved.confidence).toBe(0);
    expect(unresolved.reason).toContain('symptom tokens matched no file');
    expect(validateHostContract('localizeResult', unresolved).ok).toBe(true);
  });

  it('reads a repository directory for localization when files are not supplied', async () => {
    const directory = temporaryDirectory('host-contract-localize-');
    mkdirSync(join(directory, 'src'), { recursive: true });
    writeFileSync(join(directory, 'src', 'service.ts'), SERVICE_SOURCE);
    const provider = createCodeAnalyzerProvider({ root: null, env: {} });
    const result = await provider.localizeFault({
      repository: directory,
      stackFrame: 'at crashHere (src/service.ts:6:1)',
    });
    expect(result.file).toBe('src/service.ts');
    expect(result.line).toBe(6);
    expect(result.symbol).toBe('crashHere');
    expect(validateHostContract('localizeResult', result).ok).toBe(true);
  });

  it('refuses malformed requests with the stable input code instead of guessing', async () => {
    const provider = createCodeAnalyzerProvider({ root: null, env: {} });
    await expect(
      provider.reviewPullRequest({ repository: ' ', diff: VULNERABLE_DIFF }),
    ).rejects.toMatchObject({ code: 'E_CODE_ANALYZER_INPUT' });
    await expect(provider.reviewPullRequest({ repository: 'acme/widgets' })).rejects.toMatchObject({
      code: 'E_CODE_ANALYZER_INPUT',
    });
    await expect(
      provider.reviewPullRequest({ repository: 'acme/widgets', diff: 'not a unified diff' }),
    ).rejects.toMatchObject({ code: 'E_CODE_ANALYZER_INPUT' });
    await expect(
      provider.localizeFault({ repository: join(tmpdir(), 'does-not-exist-host-contract') }),
    ).rejects.toMatchObject({ code: 'E_CODE_ANALYZER_INPUT' });
    await expect(
      provider.indexRepository({ repository: 'acme/widgets' } as unknown as HostIndexRequest),
    ).rejects.toMatchObject({ code: 'E_CODE_ANALYZER_INPUT' });
    expect(() => hostDecisionOf('merge-anyway')).toThrow(HostContractError);
    try {
      hostDecisionOf('merge-anyway');
    } catch (error) {
      expect((error as HostContractError).code).toBe('E_CODE_ANALYZER_INPUT');
    }
  });
});

describe('the decision mapping and canonical JSON are deterministic', () => {
  it('maps the four recommendations onto three host decisions', () => {
    expect(hostDecisionOf('approve')).toBe('approve');
    expect(hostDecisionOf('approve-with-comments')).toBe('comment');
    expect(hostDecisionOf('request-changes')).toBe('request-changes');
    expect(hostDecisionOf('block')).toBe('request-changes');
  });

  it('sorts object keys at every depth without reordering arrays', () => {
    expect(stableJson({ b: 1, a: { d: 2, c: [3, 1] } })).toBe('{"a":{"c":[3,1],"d":2},"b":1}');
  });
});

describe('the reference provider returns the same shapes with an explicit degraded flag', () => {
  it('returns valid empty documents by default and never claims an analysis ran', async () => {
    const provider = createReferenceProvider();
    const describeResult = provider.describe();
    expect(validateHostContract('describe', describeResult).ok).toBe(true);
    expect(provider.kind).toBe('reference');
    expect(describeResult.provider).toBe('reference');
    expect(describeResult.available).toBe(false);
    expect(describeResult.degraded).toBe(true);

    const review = await provider.reviewPullRequest({
      repository: 'acme/widgets',
      diff: VULNERABLE_DIFF,
      files: [{ path: 'src/vulnerable.ts', text: 'eval(input);\n' }],
    });
    expect(validateHostContract('reviewResult', review).ok).toBe(true);
    expect(review.provider).toBe('reference');
    expect(review.degraded).toBe(true);
    expect(review.decision).toBe('approve');
    expect(review.comments).toEqual([]);

    const localize = await provider.localizeFault({ repository: 'acme/widgets' });
    expect(validateHostContract('localizeResult', localize).ok).toBe(true);
    expect(localize.degraded).toBe(true);
    expect(localize.file).toBeNull();

    const index = await provider.indexRepository({
      repository: 'acme/widgets',
      files: [{ path: 'a.ts', text: 'export const a = 1;\n' }],
    });
    expect(validateHostContract('indexResult', index).ok).toBe(true);
    expect(index.degraded).toBe(true);
    expect(index.files).toEqual([]);
    expect(index.digest).toMatch(/^[0-9a-f]{64}$/u);
  });

  it('serves supplied fixtures with shapes identical to the engine provider', async () => {
    const review: HostReviewResult = {
      provider: 'reference',
      upstream: 'reference-fixtures',
      repository: 'acme/widgets',
      prNumber: 7,
      commit: null,
      decision: 'comment',
      summary: {
        findings: 1,
        critical: 0,
        major: 1,
        mergeRecommendation: 'approve-with-comments',
        filesReviewed: 1,
      },
      comments: [
        {
          file: 'src/a.ts',
          line: 3,
          severity: 'high',
          rule: 'test-only',
          message: 'Focused Test Left in Code: remove .only',
          excerpt: 'it.only("x", () => {});',
        },
      ],
      reviewId: 'review-0000000000000000',
      degraded: true,
    };
    const index: HostIndexResult = {
      provider: 'reference',
      upstream: 'reference-fixtures',
      repository: 'acme/widgets',
      commit: 'abc',
      files: [
        {
          path: 'a.ts',
          symbols: [{ name: 'a', kind: 'const', startLine: 1, endLine: 1, exported: true }],
          imports: [],
        },
      ],
      edges: [],
      digest: '0'.repeat(64),
      degraded: true,
    };
    const provider = createReferenceProvider({
      reviewPullRequest: (request) => ({ ...review, repository: request.repository }),
      indexRepository: index,
    });
    const reviewed = await provider.reviewPullRequest({ repository: 'acme/other', diff: 'x' });
    expect(reviewed).toEqual({ ...review, repository: 'acme/other' });
    expect(validateHostContract('reviewResult', reviewed).ok).toBe(true);
    const indexed = await provider.indexRepository({ repository: 'acme/other', files: [] });
    expect(indexed).toEqual(index);
    expect(validateHostContract('indexResult', indexed).ok).toBe(true);
    // The fixture is cloned, so a caller mutating one result cannot mutate the next.
    reviewed.comments.push(reviewed.comments[0]!);
    const again = await provider.reviewPullRequest({ repository: 'acme/other', diff: 'x' });
    expect(again.comments).toHaveLength(1);
  });
});
