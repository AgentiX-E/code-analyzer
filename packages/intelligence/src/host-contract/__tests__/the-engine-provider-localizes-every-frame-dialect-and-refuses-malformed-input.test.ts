import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createCodeAnalyzerProvider, createReferenceProvider } from '../index.js';
import { hostCommentsOf } from '../provider.js';
import { validateHostContract } from '../schema.js';

import type { HostLocalizeResult, HostSourceFile } from '../index.js';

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

const FRAME_SOURCE = [
  '// header comment for the module',
  'export function computeTotal(items: number[]): number {',
  '  return items.reduce((sum, item) => sum + item, 0);',
  '}',
  '',
  'export function crashHere(items: number[]): number {',
  '  return computeTotal(items) + missingValue;',
  '}',
  'export function helper(): number {',
  '  return 1;',
  '}',
].join('\n');

const FRAME_FILES: HostSourceFile[] = [{ path: 'src/service.ts', text: FRAME_SOURCE }];

describe('the engine provider refuses malformed inputs and normalizes paths', () => {
  it('rejects non-array files, malformed entries and blank repositories', async () => {
    const provider = createCodeAnalyzerProvider({ root: null, env: {} });
    const malformedEntries: unknown[] = [
      null,
      'text',
      { path: 1, text: 'x' },
      { path: 'src/a.ts' },
    ];
    for (const entry of malformedEntries) {
      await expect(
        provider.reviewPullRequest({
          repository: 'acme/x',
          files: [entry] as unknown as HostSourceFile[],
        }),
      ).rejects.toMatchObject({ code: 'E_CODE_ANALYZER_INPUT' });
    }
    await expect(
      provider.reviewPullRequest({
        repository: 'acme/x',
        files: 'not-an-array' as unknown as HostSourceFile[],
      }),
    ).rejects.toMatchObject({ code: 'E_CODE_ANALYZER_INPUT' });
    await expect(
      provider.localizeFault({
        repository: 'acme/x',
        files: [null] as unknown as HostSourceFile[],
      }),
    ).rejects.toMatchObject({ code: 'E_CODE_ANALYZER_INPUT' });
    await expect(
      provider.indexRepository({
        repository: 'acme/x',
        files: [{ path: 'a.ts' }] as unknown as HostSourceFile[],
      }),
    ).rejects.toMatchObject({ code: 'E_CODE_ANALYZER_INPUT' });
  });

  it('treats a whitespace diff as absent, accepts diff-only requests and normalizes paths', async () => {
    const provider = createCodeAnalyzerProvider({ root: null, env: {} });
    const fromFiles = await provider.reviewPullRequest({
      repository: 'acme/x',
      diff: '   ',
      files: [{ path: '././src\\risky.ts', text: 'const answer = eval("1");\n' }],
    });
    expect(validateHostContract('reviewResult', fromFiles).ok).toBe(true);
    const riskyComment = fromFiles.comments[0];
    expect(riskyComment?.file).toBe('src/risky.ts');
    expect(fromFiles.prNumber).toBeNull();
    expect(fromFiles.commit).toBeNull();
    expect(fromFiles.summary.filesReviewed).toBe(1);

    const diffOnly = await provider.reviewPullRequest({
      repository: 'acme/x',
      diff: [
        'diff --git a/src/clean.ts b/src/clean.ts',
        'new file mode 100644',
        'index 0000000..1111111',
        '--- /dev/null',
        '+++ b/src/clean.ts',
        '@@ -0,0 +1,1 @@',
        "+const answer = 'ok';",
      ].join('\n'),
    });
    expect(diffOnly.decision).toBe('approve');
    expect(diffOnly.comments).toEqual([]);
    expect(diffOnly.summary.findings).toBe(0);
    expect(diffOnly.reviewId).toMatch(/^review-[0-9a-f]{16}$/u);
  });
});

describe('the engine provider localizes every stack-frame dialect and confidence tier', () => {
  it('parses Python, V8 and JVM frames and reports confidence for each resolution tier', async () => {
    const provider = createCodeAnalyzerProvider({ root: null, env: {} });
    const files: HostSourceFile[] = [
      ...FRAME_FILES,
      { path: 'app/worker.py', text: 'def retry_job(queue):\n    return queue.pop()\n' },
    ];

    const fileUrlFrame = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: 'at helper (file://././src/service.ts:9:1)',
      files,
    });
    expect(fileUrlFrame).toMatchObject({
      file: 'src/service.ts',
      line: 9,
      symbol: 'helper',
      confidence: 0.95,
    });

    const fileUrlPythonFrame = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: '  File "file://./worker.py", line 2, in retry_job',
      files,
    });
    expect(fileUrlPythonFrame).toMatchObject({
      file: 'app/worker.py',
      line: 2,
      symbol: 'retry_job',
      confidence: 0.95,
    });

    const absoluteFrame = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: 'at helper (/srv/repo/src/service.ts:9:1)',
      files,
    });
    expect(absoluteFrame.file).toBe('src/service.ts');
    expect(absoluteFrame.symbol).toBe('helper');

    const pythonWithoutFunction = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: '  File "/srv/app/worker.py", line 2',
      files,
    });
    expect(pythonWithoutFunction).toMatchObject({
      file: 'app/worker.py',
      line: 2,
      symbol: 'retry_job',
      confidence: 0.95,
    });

    const jvmOutsideDeclaration = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: 'com.acme.Order.helper(src/service.ts:1)',
      files,
    });
    expect(jvmOutsideDeclaration).toMatchObject({
      file: 'src/service.ts',
      line: 1,
      symbol: 'helper',
      confidence: 0.85,
    });
    expect(jvmOutsideDeclaration.reason).toContain('the frame function matches helper');

    const exactSymbolOutsideDeclaration = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: 'at helper (src/service.ts:1:1)',
      files,
    });
    expect(exactSymbolOutsideDeclaration.symbol).toBe('helper');
    expect(exactSymbolOutsideDeclaration.confidence).toBe(0.85);

    const unknownSymbolOutsideDeclaration = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: 'at ghost (src/service.ts:1:1)',
      files,
    });
    expect(unknownSymbolOutsideDeclaration).toMatchObject({
      file: 'src/service.ts',
      line: 1,
      symbol: null,
      confidence: 0.6,
    });

    const anonymousV8Frame = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: 'at <anonymous>(src/service.ts:1:1)',
      files,
    });
    expect(anonymousV8Frame).toMatchObject({ line: 1, symbol: null, confidence: 0.6 });

    const parenthesizedFrame = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: '(src/service.ts:1)',
      files,
    });
    expect(parenthesizedFrame).toMatchObject({ line: 1, symbol: null, confidence: 0.6 });

    const bareLocationFrame = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: 'see src/service.ts:1',
      files,
    });
    expect(bareLocationFrame).toMatchObject({ line: 1, symbol: null, confidence: 0.6 });

    const invalidLine = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: 'at crashHere (src/service.ts:0:1)',
      files,
    });
    expect(invalidLine).toMatchObject({
      file: 'src/service.ts',
      line: null,
      symbol: null,
      confidence: 0.3,
    });
    expect(invalidLine.reason).toContain('invalid line 0');

    const beyondFile = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: 'at crashHere (src/service.ts:999:1)',
      files,
    });
    expect(beyondFile).toMatchObject({
      file: 'src/service.ts',
      line: 999,
      symbol: null,
      confidence: 0.3,
    });
    expect(beyondFile.reason).toContain("beyond the file's 11 lines");

    const blankFrame = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: '   ',
      symptom: 'missingValue',
      files,
    });
    expect(blankFrame).toMatchObject({
      file: 'src/service.ts',
      line: 7,
      symbol: 'crashHere',
      confidence: 0.35,
    });

    const locationlessFrame = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: 'no frame location on this line',
      symptom: 'missingValue',
      files,
    });
    expect(locationlessFrame.file).toBe('src/service.ts');

    const windowsFrame = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: 'at helper (C:\\work\\src\\service.ts:9:1)',
      files,
    });
    expect(windowsFrame).toMatchObject({
      file: 'src/service.ts',
      line: 9,
      symbol: 'helper',
      confidence: 0.95,
    });

    const genericFrame = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: 'at helper<T> (src/service.ts:1:1)',
      files,
    });
    expect(genericFrame).toMatchObject({
      file: 'src/service.ts',
      line: 1,
      symbol: 'helper',
      confidence: 0.85,
    });

    const danglingGeneric = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: 'at helper< (src/service.ts:1:1)',
      files,
    });
    expect(danglingGeneric).toMatchObject({ symbol: null, confidence: 0.6 });

    const danglingColumn = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: 'at helper (src/service.ts:9:)',
      files,
    });
    expect(danglingColumn).toMatchObject({ file: 'src/service.ts', line: 9, symbol: 'helper' });

    for (const stackFrame of [
      'at helper (src/x-y.ts-extra:1:1)',
      'at helper (src/service.ts:abc)',
    ]) {
      const fallback = await provider.localizeFault({
        repository: 'acme/x',
        stackFrame,
        symptom: 'missingValue',
        files,
      });
      expect(fallback).toMatchObject({
        file: 'src/service.ts',
        line: 7,
        symbol: 'crashHere',
        confidence: 0.35,
      });
    }
    expect(validateHostContract('localizeResult', beyondFile).ok).toBe(true);
  });

  it('picks the shortest matching repository path when several files share a suffix', async () => {
    const provider = createCodeAnalyzerProvider({ root: null, env: {} });
    const files: HostSourceFile[] = [
      { path: 'long/path/src/service.ts', text: FRAME_SOURCE },
      { path: 'src/service.ts', text: FRAME_SOURCE },
      { path: 'a/util.ts', text: 'export function a(): number {\n  return 1;\n}\n' },
      { path: 'b/util.ts', text: 'export function b(): number {\n  return 2;\n}\n' },
    ];
    const shorter = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: 'at helper (src/service.ts:9:1)',
      files,
    });
    expect(shorter.file).toBe('src/service.ts');

    const tied = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: 'at a (util.ts:2:1)',
      files,
    });
    expect(tied.file).toBe('a/util.ts');
    expect(tied.symbol).toBe('a');
  });

  it('ranks symptom tokens by path and line hits, and explains empty or unmatched searches', async () => {
    const provider = createCodeAnalyzerProvider({ root: null, env: {} });
    const files: HostSourceFile[] = [
      {
        path: 'src/orders.ts',
        text: '// tracks orders orders\n// notes missingGlyph\nexport function placeOrder() {\n  return 1;\n}\n',
      },
      { path: 'src/other.ts', text: '// alpha\n' },
      {
        path: 'src/search.ts',
        text: '// alpha here\nexport function locate() {\n  // alpha beta\n  return 1;\n}\n',
      },
      { path: 'z/low.ts', text: '// alpha\n' },
    ];

    const pathHit = await provider.localizeFault({
      repository: 'acme/x',
      symptom: 'orders',
      files,
    });
    expect(pathHit).toMatchObject({
      file: 'src/orders.ts',
      line: 1,
      symbol: null,
      confidence: 0.35,
    });

    const multiToken = await provider.localizeFault({
      repository: 'acme/x',
      symptom: 'alpha beta',
      files,
    });
    expect(multiToken).toMatchObject({
      file: 'src/search.ts',
      line: 3,
      symbol: 'locate',
      confidence: 0.35,
    });

    const shortTokens = await provider.localizeFault({
      repository: 'acme/x',
      symptom: 'ab',
      files,
    });
    expect(shortTokens).toMatchObject({ file: null, line: null, symbol: null, confidence: 0 });
    expect(shortTokens.reason).toContain('no stack frame and no symptom token to search for');

    const missingFrameAndNoTokens = await provider.localizeFault({
      repository: 'acme/x',
      stackFrame: 'at crashHere (src/absent.ts:1:1)',
      symptom: 'ab',
      files,
    });
    expect(missingFrameAndNoTokens.confidence).toBe(0);
    expect(missingFrameAndNoTokens.reason).toContain('src/absent.ts is not in the repository');
    expect(missingFrameAndNoTokens.reason).toContain('no symptom token to search for');
  });
});

describe('the engine provider reads directories and refuses truncated checkouts', () => {
  it('reads a directory, lists related tests by every test-path convention and ignores source files', async () => {
    const directory = temporaryDirectory('host-contract-walk-');
    mkdirSync(join(directory, 'src', '__tests__'), { recursive: true });
    mkdirSync(join(directory, 'tests'), { recursive: true });
    mkdirSync(join(directory, 'spec'), { recursive: true });
    writeFileSync(join(directory, 'src', 'service.ts'), FRAME_SOURCE);
    writeFileSync(
      join(directory, 'src', 'other.ts'),
      'export function other() {\n  return 1;\n}\n',
    );
    writeFileSync(join(directory, 'src', 'helper-user.ts'), '// crashHere mentioned in source\n');
    const testFiles = [
      'tests/a.test.ts',
      'src/__tests__/b.ts',
      'spec/c.ts',
      'src/d.spec.ts',
      'test_worker.py',
      'worker_test.py',
      'OrderTest.java',
    ];
    for (const path of testFiles) {
      writeFileSync(join(directory, path), '// references crashHere and service\n');
    }
    const result = await createCodeAnalyzerProvider({ root: null, env: {} }).localizeFault({
      repository: directory,
      stackFrame: 'at crashHere (src/service.ts:7:1)',
    });
    expect(result.file).toBe('src/service.ts');
    expect(result.symbol).toBe('crashHere');
    expect(result.relatedTests).toEqual([...testFiles].sort());
  });

  it('rejects a regular file as a repository and a checkout over the localize ceiling', async () => {
    const directory = temporaryDirectory('host-contract-file-');
    const filePath = join(directory, 'not-a-directory.ts');
    writeFileSync(filePath, 'export const x = 1;\n');
    const provider = createCodeAnalyzerProvider({ root: null, env: {} });
    await expect(
      provider.localizeFault({ repository: filePath, stackFrame: 'src/x.ts:1' }),
    ).rejects.toMatchObject({ code: 'E_CODE_ANALYZER_INPUT' });

    const wide = temporaryDirectory('host-contract-wide-');
    mkdirSync(join(wide, 'src'), { recursive: true });
    writeFileSync(join(wide, 'src', 'a.ts'), 'export const a = 1;\n');
    writeFileSync(join(wide, 'src', 'b.ts'), 'export const b = 2;\n');
    const limiting = createCodeAnalyzerProvider({ root: null, env: {}, maxLocalizeFiles: 1 });
    await expect(limiting.localizeFault({ repository: wide })).rejects.toMatchObject({
      code: 'E_CODE_ANALYZER_INPUT',
    });
  });
});

describe('the engine provider indexes Go modules, same-line imports and deduplicated edges', () => {
  it('resolves Go module imports, parses go.mod variants and sorts imports and edges', async () => {
    const provider = createCodeAnalyzerProvider({ root: null, env: {} });
    const goFiles: HostSourceFile[] = [
      { path: 'go.mod', text: 'module example.com/demo\n\ngo 1.22\n' },
      {
        path: 'main.go',
        text: [
          'package main',
          '',
          'import (',
          '  "fmt"',
          '  "example.com/demo/internal/util"',
          ')',
          '',
          'func main() { fmt.Println(util.Add(1, 2)) }',
          '',
        ].join('\n'),
      },
      {
        path: 'internal/util/util.go',
        text: 'package util\n\nfunc Add(a, b int) int { return a + b }\n',
      },
      { path: 'app.py', text: 'import zlib, json\nfrom collections import deque\n' },
      {
        path: 'src/a.ts',
        text: "import { one } from './c.js';\nimport { two } from './d.js';\nexport const v = one() + two();\n",
      },
      {
        path: 'src/b.ts',
        text: "import { one } from './c.js';\nexport function b() { return one(); }\n",
      },
      {
        path: 'src/c.ts',
        text: 'export function one() { return 1; }\n',
      },
      {
        path: 'src/d.ts',
        text: 'export function two() { return 2; }\n',
      },
      {
        path: 'src/dupe.ts',
        text: "import { one, two } from './mixed.js';\nexport function useIt() { return one() + two(); }\n",
      },
      {
        path: 'src/mixed.ts',
        text: 'export function one() { return 1; }\nexport function two() { return 2; }\n',
      },
      {
        path: 'src/missing.ts',
        text: "import { nope } from './absent.js';\nexport const n = nope;\n",
      },
    ];
    const result = await provider.indexRepository({ repository: 'acme/x', files: goFiles });
    expect(validateHostContract('indexResult', result).ok).toBe(true);
    expect(result.commit).toBeNull();
    expect(result.degraded).toBe(true);

    const main = result.files.find((file) => file.path === 'main.go');
    expect(main?.imports).toEqual([
      { specifier: 'fmt', line: 4, target: null, why: 'external' },
      {
        specifier: 'example.com/demo/internal/util',
        line: 5,
        target: 'internal/util/util.go',
        why: 'resolved',
      },
    ]);
    expect(result.edges).toContainEqual({ from: 'main.go', to: 'internal/util/util.go' });

    const python = result.files.find((file) => file.path === 'app.py');
    expect(python?.imports.map((entry) => entry.specifier)).toEqual([
      'json',
      'zlib',
      'collections',
    ]);
    expect(python?.imports.map((entry) => entry.line)).toEqual([1, 1, 2]);

    const missing = result.files.find((file) => file.path === 'src/missing.ts');
    expect(missing?.imports[0]?.why).toBe('missing');

    const edges = result.edges.map((edge) => `${edge.from}->${edge.to}`);
    expect(edges).toContain('src/a.ts->src/c.ts');
    expect(edges).toContain('src/a.ts->src/d.ts');
    expect(edges).toContain('src/b.ts->src/c.ts');
    expect(edges.filter((edge) => edge === 'src/dupe.ts->src/mixed.ts')).toHaveLength(1);

    const reversed = await provider.indexRepository({
      repository: 'acme/x',
      files: [...goFiles].reverse(),
    });
    expect(reversed.edges).toEqual(result.edges);
    expect(reversed.files.map((file) => file.path)).toEqual(result.files.map((file) => file.path));
  });

  it('treats a go.mod without a module directive as having no module name', async () => {
    const provider = createCodeAnalyzerProvider({ root: null, env: {} });
    const result = await provider.indexRepository({
      repository: 'acme/x',
      commit: 'abc123',
      files: [
        { path: '././go.mod', text: 'go 1.22\n' },
        { path: 'main.go', text: 'package main\n\nfunc main() {}\n' },
      ],
    });
    expect(result.commit).toBe('abc123');
    expect(result.files.map((file) => file.path)).toEqual(['go.mod', 'main.go']);
    const goMod = result.files.find((file) => file.path === 'go.mod');
    expect(goMod?.symbols).toEqual([]);
  });
});

describe('the comment mapper reports fallbacks and orders every comparator tier', () => {
  it('falls back to content or category when a finding or rule is absent and sorts stably', () => {
    const result = {
      lensReports: [
        {
          findings: [
            {
              id: 'f1',
              lens: 'security',
              category: 'security',
              severity: 'critical',
              title: 'Rule finding',
              description: 'Description one',
              evidence: {
                filePath: 'src/a.ts',
                startLine: 5,
                endLine: 5,
                codeSnippet: 'code',
                lens: 'security',
                ruleId: 'rule-1',
              },
            },
            {
              id: 'f3',
              lens: 'style',
              category: 'style',
              severity: 'low',
              title: 'Style finding',
              description: 'Description three',
              evidence: {
                filePath: 'src/a.ts',
                startLine: 2,
                endLine: 2,
                codeSnippet: 'code',
                lens: 'style',
              },
            },
            {
              id: 'f4',
              lens: 'security',
              category: 'security',
              severity: 'medium',
              title: 'Tie finding',
              description: 'Description four',
              evidence: {
                filePath: 'src/a.ts',
                startLine: 2,
                endLine: 2,
                codeSnippet: 'code',
                lens: 'security',
                ruleId: undefined,
              },
            },
          ],
        },
      ],
      comments: [
        {
          id: 'f1',
          path: './src/a.ts',
          content: 'raw one',
          startLine: 5,
          endLine: 5,
          existingCode: 'code',
          category: 'security',
          severity: 'critical',
        },
        {
          id: 'orphan',
          path: 'src/a.ts',
          content: 'orphan content',
          startLine: 2,
          endLine: 2,
          existingCode: 'code',
          category: 'style',
          severity: 'low',
        },
        {
          id: 'f3',
          path: 'src/a.ts',
          content: 'raw three',
          startLine: 2,
          endLine: 2,
          existingCode: 'code',
          category: 'style',
          severity: 'low',
        },
        {
          id: 'f4',
          path: 'src/a.ts',
          content: 'raw four',
          startLine: 2,
          endLine: 2,
          existingCode: 'code',
          category: 'style',
          severity: 'medium',
        },
        {
          id: 'f2',
          path: './src/b.ts',
          content: 'raw two',
          startLine: 1,
          endLine: 1,
          existingCode: 'code',
          category: 'security',
          severity: 'low',
        },
      ],
    };
    const comments = hostCommentsOf(result as unknown as Parameters<typeof hostCommentsOf>[0]);
    expect(comments.map((comment) => `${comment.file}:${comment.line}:${comment.rule}`)).toEqual([
      'src/a.ts:2:style',
      'src/a.ts:2:style',
      'src/a.ts:2:style',
      'src/a.ts:5:rule-1',
      'src/b.ts:1:security',
    ]);
    const orphan = comments.find((comment) => comment.message === 'orphan content');
    expect(orphan?.rule).toBe('style');
    const fallbackFinding = comments.find(
      (comment) => comment.message === 'Tie finding: Description four',
    );
    expect(fallbackFinding?.rule).toBe('style');
    expect(orphan?.file).toBe('src/a.ts');
    const ruleFinding = comments.find((comment) => comment.line === 5);
    expect(ruleFinding?.message).toBe('Rule finding: Description one');
    const styleFinding = comments.find(
      (comment) => comment.message === 'Style finding: Description three',
    );
    expect(styleFinding?.rule).toBe('style');
    for (const comment of comments) {
      expect(Object.keys(comment).sort()).toEqual([
        'excerpt',
        'file',
        'line',
        'message',
        'rule',
        'severity',
      ]);
    }
  });
});

describe('the reference provider serves fixtures and validates its own inputs', () => {
  it('serves describe and localize fixtures and marks default documents degraded', async () => {
    const describeFixture = {
      provider: 'reference' as const,
      contractVersion: '1.0.0',
      available: true,
      detection: { found: true, built: true, root: '/fixture', packages: ['core'] },
      degraded: false,
    };
    const localizeFixture: HostLocalizeResult = {
      provider: 'reference',
      upstream: 'reference-fixtures',
      repository: 'acme/x',
      service: 'api',
      file: 'src/a.ts',
      line: 1,
      symbol: 'a',
      confidence: 0.5,
      reason: 'fixture',
      symptom: 's',
      relatedTests: [],
      degraded: true,
    };
    const provider = createReferenceProvider({
      describe: describeFixture,
      localizeFault: (request) => ({ ...localizeFixture, repository: request.repository }),
    });
    const described = provider.describe();
    expect(described).toEqual(describeFixture);
    described.detection.packages.push('mutated');
    expect(provider.describe().detection.packages).toEqual(['core']);

    const localized = await provider.localizeFault({
      repository: 'acme/other',
      service: 'api',
      symptom: 's',
    });
    expect(localized).toEqual({ ...localizeFixture, repository: 'acme/other' });
    expect(validateHostContract('localizeResult', localized).ok).toBe(true);

    const empty = createReferenceProvider();
    const defaultLocalize = await empty.localizeFault({
      repository: 'acme/x',
      service: 'api',
      symptom: 'boom',
    });
    expect(defaultLocalize).toMatchObject({
      service: 'api',
      symptom: 'boom',
      confidence: 0,
      degraded: true,
    });

    const defaultReview = await empty.reviewPullRequest({
      repository: 'acme/x',
      diff: 'diff',
      prNumber: 4,
      commit: 'deadbeef',
    });
    expect(defaultReview).toMatchObject({
      prNumber: 4,
      commit: 'deadbeef',
      degraded: true,
      summary: { filesReviewed: 0 },
    });
    const defaultIndex = await empty.indexRepository({
      repository: 'acme/x',
      commit: 'deadbeef',
      files: [],
    });
    expect(defaultIndex.commit).toBe('deadbeef');
    expect(validateHostContract('reviewResult', defaultReview).ok).toBe(true);
    expect(validateHostContract('indexResult', defaultIndex).ok).toBe(true);
  });

  it('rejects blank repositories and malformed index files even for fixtures', async () => {
    const provider = createReferenceProvider();
    await expect(provider.reviewPullRequest({ repository: ' ', diff: 'x' })).rejects.toMatchObject({
      code: 'E_CODE_ANALYZER_INPUT',
    });
    await expect(provider.localizeFault({ repository: '' })).rejects.toMatchObject({
      code: 'E_CODE_ANALYZER_INPUT',
    });
    await expect(
      provider.indexRepository({
        repository: 'acme/x',
        files: 'bad' as unknown as HostSourceFile[],
      }),
    ).rejects.toMatchObject({ code: 'E_CODE_ANALYZER_INPUT' });
  });
});

describe('the provider instance exposes its kind and describe status', () => {
  it('reports the engine and reference kinds and degrades when no installation is built', () => {
    const engine = createCodeAnalyzerProvider({ root: null, env: {} });
    expect(engine.kind).toBe('code-analyzer');
    expect(engine.describe().provider).toBe('code-analyzer');
    expect(engine.describe().degraded).toBe(true);
    const reference = createReferenceProvider();
    expect(reference.kind).toBe('reference');
    const review = reference.reviewPullRequest({
      repository: 'acme/x',
      diff: 'x',
    });
    expect(review).toBeInstanceOf(Promise);
  });
});
