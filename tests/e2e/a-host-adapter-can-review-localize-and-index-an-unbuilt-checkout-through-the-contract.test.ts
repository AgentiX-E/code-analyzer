/**
 * **As a host developer, I can index, localize and review through the published contract without reading analyzer
 * internals, I am told explicitly when the checkout I point at is unbuilt, and the same calls clear when it is built.**
 *
 * The unit suite checks the shapes in memory. This case runs the integrator's story on real files on disk: a temporary
 * checkout holding a polymorphic source set, a temporary code-analyzer installation that starts without `dist/` and is
 * then built, and the committed JSON Schema as the artifact the host depends on. Every response crosses a JSON
 * round-trip and is validated against the contract before it is read.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  HOST_CONTRACT_VERSION,
  HOST_REQUIRED_PACKAGES,
  VOLATILE_FIELDS,
  analyzeBatch,
  createCodeAnalyzerProvider,
  createReferenceProvider,
  describeHost,
  digestOf,
  validateHostContract,
} from '@code-analyzer/intelligence';

import type { HostBatchTask, HostReviewResult, HostSourceFile } from '@code-analyzer/intelligence';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SCHEMA_PATH = join(
  ROOT,
  'contracts',
  'code-intelligence',
  HOST_CONTRACT_VERSION,
  'schema.json',
);
const temporaryDirectories: string[] = [];

function temporaryDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

function makeInstallation(built: boolean): string {
  const root = temporaryDirectory('host-adapter-installation-');
  for (const name of HOST_REQUIRED_PACKAGES) {
    const packageDirectory = join(root, 'packages', name);
    mkdirSync(packageDirectory, { recursive: true });
    writeFileSync(
      join(packageDirectory, 'package.json'),
      JSON.stringify({ name: `@code-analyzer/${name}`, version: '0.0.0' }),
    );
    if (built) {
      mkdirSync(join(packageDirectory, 'dist'), { recursive: true });
      writeFileSync(join(packageDirectory, 'dist', 'index.js'), 'export {};\n');
    }
  }
  return root;
}

function buildInstallation(root: string): void {
  for (const name of HOST_REQUIRED_PACKAGES) {
    const dist = join(root, 'packages', name, 'dist');
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dist, 'index.js'), 'export {};\n');
  }
}

const FILES: HostSourceFile[] = [
  {
    path: 'src/service.ts',
    text: [
      'export function computeTotal(items: number[]): number {',
      '  return items.reduce((sum, item) => sum + item, 0);',
      '}',
      '',
      'export function crashHere(items: number[]): number {',
      '  return computeTotal(items) + missingValue;',
      '}',
    ].join('\n'),
  },
  {
    path: 'src/entry.ts',
    text: "import { crashHere } from './service.js';\nexport const run = (items: number[]): number => crashHere(items);\n",
  },
  {
    path: 'tests/service.test.ts',
    text: "import { crashHere } from '../src/service.js';\nvoid crashHere;\n",
  },
  { path: 'app/worker.py', text: 'def retry_job(queue):\n    return queue.pop()\n' },
];

const DIFF = [
  'diff --git a/src/entry.ts b/src/entry.ts',
  'new file mode 100644',
  'index 0000000..1111111',
  '--- /dev/null',
  '+++ b/src/entry.ts',
  '@@ -0,0 +1,2 @@',
  '+import { crashHere } from "./service.js";',
  '+export const run = (items: number[]): number => crashHere(items);',
  'diff --git a/src/vulnerable.ts b/src/vulnerable.ts',
  'new file mode 100644',
  'index 0000000..2222222',
  '--- /dev/null',
  '+++ b/src/vulnerable.ts',
  '@@ -0,0 +1,3 @@',
  '+export function runInput(input: string): unknown {',
  '+  return eval(input);',
  '+}',
].join('\n');

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop();
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

describe('a host adapter indexes, localizes and reviews a checkout through the published contract', () => {
  it('reads the committed schema and reports an unbuilt installation with the stable code and degraded flag', () => {
    const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')) as {
      $defs: Record<string, unknown>;
    };
    for (const definition of [
      'HostDescribeResult',
      'HostReviewResult',
      'HostLocalizeResult',
      'HostIndexResult',
    ]) {
      expect(schema.$defs[definition]).toBeDefined();
    }

    const installation = makeInstallation(false);
    const status = describeHost({ root: installation, env: {} });
    expect(status.available).toBe(false);
    expect(status.degraded).toBe(true);
    expect(status.code).toBe('E_CODE_ANALYZER_NOT_BUILT');
    expect(status.reason).toBe('packages present but dist missing');
    expect(validateHostContract('describe', status)).toEqual({ ok: true, errors: [] });
  });

  it('serves index, localization and review on the unbuilt checkout with degraded true and valid JSON shapes', async () => {
    const installation = makeInstallation(false);
    const provider = createCodeAnalyzerProvider({ root: installation, env: {} });

    const index = JSON.parse(
      JSON.stringify(
        await provider.indexRepository({
          repository: 'acme/orders',
          commit: '3333333333333333333333333333333333333333',
          files: FILES,
        }),
      ),
    ) as Record<string, unknown>;
    expect(validateHostContract('indexResult', index)).toEqual({ ok: true, errors: [] });
    expect(index['degraded']).toBe(true);
    expect(index['provider']).toBe('code-analyzer');
    const indexFiles = index['files'] as Array<{ path: string; symbols: unknown[] }>;
    expect(indexFiles.map((file) => file.path)).toContain('app/worker.py');
    expect(indexFiles.find((file) => file.path === 'src/entry.ts')?.symbols.length).toBeGreaterThan(
      0,
    );
    expect(index['edges']).toEqual([
      { from: 'src/entry.ts', to: 'src/service.ts' },
      { from: 'tests/service.test.ts', to: 'src/service.ts' },
    ]);

    const localized = JSON.parse(
      JSON.stringify(
        await provider.localizeFault({
          repository: 'acme/orders',
          service: 'orders-api',
          symptom: 'TypeError: cannot read missingValue',
          stackFrame: 'TypeError: boom\n    at crashHere (src/service.ts:6:12)',
          files: FILES,
        }),
      ),
    ) as Record<string, unknown>;
    expect(validateHostContract('localizeResult', localized)).toEqual({ ok: true, errors: [] });
    expect(localized).toMatchObject({
      provider: 'code-analyzer',
      service: 'orders-api',
      file: 'src/service.ts',
      line: 6,
      symbol: 'crashHere',
      degraded: true,
    });
    expect(localized['confidence']).toBe(0.95);
    expect(localized['relatedTests']).toEqual(['tests/service.test.ts']);

    const review = JSON.parse(
      JSON.stringify(
        await provider.reviewPullRequest({
          repository: 'acme/orders',
          prNumber: 9,
          title: 'Add entry and input evaluation',
          commit: '4444444444444444444444444444444444444444',
          diff: DIFF,
          files: [
            ...FILES,
            {
              path: 'src/vulnerable.ts',
              text: 'export function runInput(input: string): unknown {\n  return eval(input);\n}\n',
            },
          ],
        }),
      ),
    ) as unknown as HostReviewResult;
    expect(validateHostContract('reviewResult', review)).toEqual({ ok: true, errors: [] });
    expect(review.provider).toBe('code-analyzer');
    expect(review.degraded).toBe(true);
    expect(review.decision).toBe('request-changes');
    expect(review.prNumber).toBe(9);
    expect(review.summary.filesReviewed).toBe(2);
    expect(
      review.comments.some(
        (comment) => comment.rule === 'sec-eval' && comment.file === 'src/vulnerable.ts',
      ),
    ).toBe(true);
  });

  it('runs one mixed batch in request order, isolates a refusal and digests results deterministically', async () => {
    const provider = createCodeAnalyzerProvider({ root: null, env: {} });
    const tasks: HostBatchTask[] = [
      {
        kind: 'review',
        request: { repository: 'acme/orders', prNumber: 9, diff: DIFF, files: FILES },
      },
      {
        kind: 'localize',
        request: {
          repository: 'acme/orders',
          stackFrame: 'at crashHere (src/service.ts:6:12)',
          files: FILES,
        },
      },
      { kind: 'review', request: { repository: '' } },
      { kind: 'index', request: { repository: 'acme/orders', files: FILES } },
    ];

    const first = await analyzeBatch(provider, tasks, { concurrency: 2 });
    const second = await analyzeBatch(provider, tasks, { concurrency: 4 });

    expect(first.map((outcome) => [outcome.index, outcome.kind, outcome.ok])).toEqual([
      [0, 'review', true],
      [1, 'localize', true],
      [2, 'review', false],
      [3, 'index', true],
    ]);
    expect(first[2]).toMatchObject({
      ok: false,
      index: 2,
      kind: 'review',
      error: { code: 'E_CODE_ANALYZER_INPUT' },
    });
    const digest = (outcomes: typeof first): string =>
      digestOf(outcomes, { omit: VOLATILE_FIELDS });
    expect(digest(first)).toBe(digest(second));
    expect(digest(first)).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('clears degraded once the same installation is built and keeps one shape for the reference provider', async () => {
    const installation = makeInstallation(false);
    const provider = createCodeAnalyzerProvider({ root: installation, env: {} });
    const before = await provider.localizeFault({
      repository: 'acme/orders',
      stackFrame: 'at crashHere (src/service.ts:6:12)',
      files: FILES,
    });
    expect(before.degraded).toBe(true);

    buildInstallation(installation);
    const status = describeHost({ root: installation, env: {} });
    expect(status.available).toBe(true);
    expect(status.degraded).toBe(false);
    expect('code' in status).toBe(false);
    expect(validateHostContract('describe', status).ok).toBe(true);

    const after = await provider.localizeFault({
      repository: 'acme/orders',
      stackFrame: 'at crashHere (src/service.ts:6:12)',
      files: FILES,
    });
    expect(after.degraded).toBe(false);
    expect(after.file).toBe(before.file);
    expect(after.symbol).toBe(before.symbol);
    expect(validateHostContract('localizeResult', after).ok).toBe(true);

    const reference = createReferenceProvider({
      reviewPullRequest: (request) => ({
        provider: 'reference',
        upstream: 'reference-fixtures',
        repository: request.repository,
        prNumber: request.prNumber ?? null,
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
            line: 1,
            severity: 'high',
            rule: 'rule',
            message: 'message',
            excerpt: 'excerpt',
          },
        ],
        reviewId: 'review-0123456789abcdef',
        degraded: true,
      }),
    });
    const fixture = await reference.reviewPullRequest({
      repository: 'acme/orders',
      prNumber: 9,
      diff: DIFF,
    });
    expect(validateHostContract('reviewResult', fixture)).toEqual({ ok: true, errors: [] });
    expect(fixture.comments).toHaveLength(1);
    expect(fixture.degraded).toBe(true);
  });
});
