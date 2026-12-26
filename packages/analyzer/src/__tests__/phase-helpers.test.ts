// @code-analyzer/analyzer — Tests for Pipeline Phase Helpers
// Covers every exported helper in phase-helpers.ts: gitignore parsing/matching,
// file/directory skipping, hashing, directory walking, capture-to-symbol
// conversion, provider loading, simple hashing, and import-path resolution.

import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CAPTURE_TAGS, SUPPORTED_LANGUAGES } from '@code-analyzer/shared';
import type { UnifiedCapture, DiscoveredFile } from '@code-analyzer/shared';

import {
  SKIP_DIRECTORIES,
  SKIP_FILE_PATTERNS,
  parseGitignore,
  matchesGitignore,
  shouldSkipFile,
  shouldSkipDirectory,
  computeHash,
  walkDirectory,
  captureTagToNodeLabel,
  captureTagToReferenceKind,
  groupCaptures,
  getOrLoadProvider,
  providerLoaders,
  simpleHash,
  resolveImportPath,
} from '../pipeline/phase-helpers.js';
import { buildPackageRoots } from '../resolution/package-roots.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

async function withTempDir<T>(fn: (dir: string) => T | Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'ca-phase-helpers-'));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The smallest PDF whose text a reader can recover: one page, one uncompressed content stream, one text object.
 *
 * **Written by hand rather than produced by a library**, because the point of the case is the reader's dispatch - a
 * `.pdf` goes through the extractor instead of `readFile(…, 'utf-8')` - and a fixture that needed a generator would
 * make the test about the generator.
 */
function minimalPdf(text: string): string {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  return [
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj',
    `4 0 obj << /Length ${stream.length} >>`,
    'stream',
    stream,
    'endstream',
    'endobj',
    'trailer << /Root 1 0 R >>',
    '%%EOF',
    '',
  ].join('\n');
}

function makeCapture(
  tag: UnifiedCapture['tag'],
  overrides: Partial<UnifiedCapture> = {},
): UnifiedCapture {
  return {
    tag,
    text: 'sample',
    startLine: 1,
    endLine: 1,
    startByte: 0,
    endByte: 0,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Skip constants
// ---------------------------------------------------------------------------

describe('SKIP_DIRECTORIES', () => {
  it('contains every build/vcs/coverage directory', () => {
    for (const dir of [
      'node_modules',
      '.git',
      'dist',
      'build',
      '__pycache__',
      '.next',
      'target',
      '.cache',
      '.idea',
      '.vscode',
      'coverage',
      '.nyc_output',
    ]) {
      expect(SKIP_DIRECTORIES.has(dir)).toBe(true);
    }
  });

  it('does not contain ordinary source directories', () => {
    expect(SKIP_DIRECTORIES.has('src')).toBe(false);
    expect(SKIP_DIRECTORIES.has('lib')).toBe(false);
  });
});

describe('SKIP_FILE_PATTERNS', () => {
  it('skips dotfiles, minified bundles, and declaration files', () => {
    expect(SKIP_FILE_PATTERNS.some((p) => p.test('.env'))).toBe(true);
    expect(SKIP_FILE_PATTERNS.some((p) => p.test('lib.min.js'))).toBe(true);
    expect(SKIP_FILE_PATTERNS.some((p) => p.test('lib.min.css'))).toBe(true);
    expect(SKIP_FILE_PATTERNS.some((p) => p.test('types.d.ts'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// parseGitignore
// ---------------------------------------------------------------------------

describe('parseGitignore', () => {
  it('returns an empty list when no .gitignore exists', async () => {
    await withTempDir((dir) => {
      expect(parseGitignore(dir)).toEqual([]);
    });
  });

  it('strips comments and blank lines and trims whitespace', async () => {
    await withTempDir((dir) => {
      writeFileSync(join(dir, '.gitignore'), '# comment\nnode_modules/\n\n  dist  \n*.log\n');
      expect(parseGitignore(dir)).toEqual(['node_modules/', 'dist', '*.log']);
    });
  });
});

// ---------------------------------------------------------------------------
// matchesGitignore
// ---------------------------------------------------------------------------

describe('matchesGitignore', () => {
  it('matches a directory pattern against itself and its children', () => {
    expect(matchesGitignore('build', ['build/'])).toBe(true);
    expect(matchesGitignore('build/out.js', ['build/'])).toBe(true);
    expect(matchesGitignore('other/out.js', ['build/'])).toBe(false);
  });

  it('matches a glob pattern against path and basename', () => {
    expect(matchesGitignore('src/a.log', ['*.log'])).toBe(true);
    expect(matchesGitignore('a.log', ['*.log'])).toBe(true);
    expect(matchesGitignore('src/a.txt', ['*.log'])).toBe(false);
  });

  it('matches an exact pattern against path or basename', () => {
    expect(matchesGitignore('secret.ts', ['secret.ts'])).toBe(true);
    expect(matchesGitignore('src/secret.ts', ['secret.ts'])).toBe(true);
    expect(matchesGitignore('src/other.ts', ['secret.ts'])).toBe(false);
  });

  it('returns false for an empty pattern list', () => {
    expect(matchesGitignore('anything.ts', [])).toBe(false);
  });

  // **`spring-petclinic` writes exactly this pair**, and without the negation the one stylesheet the project keeps
  // was dropped: `*.css` says every stylesheet, `!petclinic.css` says except this one.
  it('re-includes a path that a later negation names', () => {
    const patterns = ['*.css', '!petclinic.css'];
    expect(
      matchesGitignore('src/main/resources/static/resources/css/petclinic.css', patterns),
    ).toBe(false);
    expect(matchesGitignore('src/main/resources/static/resources/css/other.css', patterns)).toBe(
      true,
    );
  });

  it('lets the last matching rule decide, in file order', () => {
    expect(matchesGitignore('a.ts', ['!a.ts', '*.ts'])).toBe(true);
    expect(matchesGitignore('a.ts', ['*.ts', '!a.ts'])).toBe(false);
  });

  it('anchors a leading slash to the repository root', () => {
    expect(matchesGitignore('dist', ['/dist/'])).toBe(true);
    expect(matchesGitignore('packages/x/dist', ['/dist/'])).toBe(false);
    expect(matchesGitignore('packages/x/dist', ['dist/'])).toBe(true);
  });

  it('lets ** cross directories while a single * does not', () => {
    expect(matchesGitignore('src/main/java/out', ['**/out/'])).toBe(true);
    expect(matchesGitignore('src/main/java/out', ['*/out/'])).toBe(false);
  });

  // **A rule with nothing left in it names nothing**, and a `.gitignore` edited by hand collects them: a lone `!`
  // left behind when a negation was deleted, and a lone `/` from the root marker being kept by mistake. Both must be
  // skipped rather than matched, because `''` as a pattern matches every path there is.
  it('ignores a rule that has no pattern left in it', () => {
    expect(matchesGitignore('src/app.ts', ['!'])).toBe(false);
    expect(matchesGitignore('src/app.ts', ['/'])).toBe(false);
    expect(matchesGitignore('src/app.ts', ['', '!'])).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// shouldSkipFile / shouldSkipDirectory
// ---------------------------------------------------------------------------

describe('shouldSkipFile', () => {
  it('skips dotfiles, minified bundles, and declaration files', () => {
    expect(shouldSkipFile('/a/.env', '.env')).toBe(true);
    expect(shouldSkipFile('/a/x.min.js', 'x.min.js')).toBe(true);
    expect(shouldSkipFile('/a/x.d.ts', 'x.d.ts')).toBe(true);
  });

  it('keeps ordinary source files', () => {
    expect(shouldSkipFile('/a/app.ts', 'app.ts')).toBe(false);
    expect(shouldSkipFile('/a/util.js', 'util.js')).toBe(false);
  });
});

describe('shouldSkipDirectory', () => {
  it('skips known generated directories', () => {
    expect(shouldSkipDirectory('node_modules')).toBe(true);
    expect(shouldSkipDirectory('.git')).toBe(true);
  });

  it('keeps ordinary directories', () => {
    expect(shouldSkipDirectory('src')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// computeHash
// ---------------------------------------------------------------------------

describe('computeHash', () => {
  it('returns the SHA-256 hex digest', () => {
    // Known SHA-256 vector for "abc".
    expect(computeHash('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('is deterministic and differs across inputs', () => {
    expect(computeHash('a')).toBe(computeHash('a'));
    expect(computeHash('a')).not.toBe(computeHash('b'));
  });
});

// ---------------------------------------------------------------------------
// walkDirectory
// ---------------------------------------------------------------------------

describe('walkDirectory', () => {
  it('discovers files recursively with language detection and hashing', async () => {
    await withTempDir(async (dir) => {
      mkdirSync(join(dir, 'src'));
      mkdirSync(join(dir, 'sub'));
      writeFileSync(join(dir, 'src', 'app.ts'), 'export const a = 1;\n');
      writeFileSync(join(dir, 'sub', 'nested.py'), 'def f():\n  pass\n');
      writeFileSync(join(dir, 'note.txt'), 'plain text\n');

      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1000);
      const names = results.map((f) => f.filePath.split('/').slice(-2).join('/')).sort();
      expect(names).toEqual(['src/app.ts', 'sub/nested.py']);
      expect(results.every((f) => f.hash === computeHash(f.content))).toBe(true);
    });
  });

  // **A PDF is text, and the default reader decodes it rather than handing back bytes.** The dispatch is one line
  // and it is the line every "what does `docs/spec.pdf` say" question depends on, so it is read through
  // `walkDirectory` - the production path - with a real PDF on disk rather than by calling the reader directly.
  it('reads a PDF as decoded text, not as bytes', async () => {
    await withTempDir(async (dir) => {
      writeFileSync(join(dir, 'spec.pdf'), minimalPdf('retries are capped at three'));
      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1000);
      const found = results.find((f) => f.language === 'pdf');
      expect(found).toBeDefined();
      expect(found!.content).toContain('retries are capped at three');
    });
  });

  it('skips generated directories (node_modules)', async () => {
    await withTempDir(async (dir) => {
      mkdirSync(join(dir, 'node_modules'), { recursive: true });
      writeFileSync(join(dir, 'node_modules', 'pkg.ts'), 'export {};\n');
      writeFileSync(join(dir, 'app.ts'), 'export const a = 1;\n');

      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1000);
      expect(results.map((f) => f.filePath.split('/').pop())).toEqual(['app.ts']);
    });
  });

  // **The include list, which the configuration has carried since the schema was written and which no walk read.**
  // `docs/CONFIGURATION.md` promised "glob patterns to restrict which files are analyzed"; a reader who wrote
  // `["src/**"]` got the whole checkout, and on a fifteen-thousand-file repository the promise was worth minutes and
  // gigabytes. `2026-11-06-the-scope-nobody-honoured.md` states the measurement.
  it('discovers only the files the include list admits', async () => {
    await withTempDir(async (dir) => {
      mkdirSync(join(dir, 'src'));
      mkdirSync(join(dir, 'docs'));
      writeFileSync(join(dir, 'src', 'A.kt'), 'class A\n');
      writeFileSync(join(dir, 'src', 'B.java'), 'class B {}\n');
      writeFileSync(join(dir, 'docs', 'C.kt'), 'class C\n');
      writeFileSync(join(dir, 'root.kt'), 'class Root\n');

      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1000, {
        includePatterns: ['**/*.kt'],
      });
      // **The root file is in it.** `**/*.kt` compiled to `^.*/[^/]*\.kt$` before the shared matcher, which needs a
      // slash and therefore excluded the one file nearest the top of every Kotlin checkout.
      expect(results.map((f) => f.filePath.split('/').pop()).sort()).toEqual([
        'A.kt',
        'C.kt',
        'root.kt',
      ]);
    });
  });

  it('restricts the walk to a directory prefix', async () => {
    await withTempDir(async (dir) => {
      mkdirSync(join(dir, 'src', 'main'), { recursive: true });
      mkdirSync(join(dir, 'lib'));
      writeFileSync(join(dir, 'src', 'main', 'A.kt'), 'class A\n');
      writeFileSync(join(dir, 'lib', 'B.kt'), 'class B\n');

      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1000, {
        includePatterns: ['src/**'],
      });
      expect(results.map((f) => f.filePath.split('/').pop())).toEqual(['A.kt']);
    });
  });

  it('never reads a file the include list excludes', async () => {
    await withTempDir(async (dir) => {
      writeFileSync(join(dir, 'keep.kt'), 'class Keep\n');
      writeFileSync(join(dir, 'skip.java'), 'class Skip {}\n');

      const read: string[] = [];
      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1000, {
        includePatterns: ['*.kt'],
        readSource: async (filePath) => {
          read.push(filePath.split('/').pop()!);
          return readFileSync(filePath, 'utf-8');
        },
      });
      // **The filter is before the read, and that is the whole benefit**: a file that is filtered after `readSource`
      // costs exactly what an unfiltered walk costs.
      expect(read).toEqual(['keep.kt']);
      expect(results.map((f) => f.filePath.split('/').pop())).toEqual(['keep.kt']);
    });
  });

  it('discovering everything when no include list is given', async () => {
    await withTempDir(async (dir) => {
      writeFileSync(join(dir, 'a.kt'), 'class A\n');
      writeFileSync(join(dir, 'b.py'), 'x = 1\n');
      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1000);
      expect(results).toHaveLength(2);
    });
  });

  // **The exclude list, which is the other half of the same promise.** `excludePatterns` is in the schema, in the
  // configuration file `init` writes, and in the `--exclude` flag's own documentation — and until this list was read,
  // `analyze --exclude "**/*.test.ts"` discovered the test files anyway. The flag was not ignored politely: it was
  // parsed, merged into the configuration, and then dropped by the only code that could have acted on it.
  it('skips the files the exclude list names', async () => {
    await withTempDir(async (dir) => {
      writeFileSync(join(dir, 'app.ts'), 'export const a = 1;\n');
      writeFileSync(join(dir, 'app.test.ts'), 'export const b = 2;\n');
      writeFileSync(join(dir, 'notes.md'), '# notes\n');

      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1000, {
        excludePatterns: ['**/*.test.ts'],
      });
      // **`notes.md` stays, and that is the assertion.** An exclusion names exactly what it excludes; a list that also
      // swallowed a file nobody mentioned would be indistinguishable from a broken include list.
      expect(results.map((f) => f.filePath.split('/').pop())).toEqual(['app.ts', 'notes.md']);
    });
  });

  it('excludes by directory prefix', async () => {
    await withTempDir(async (dir) => {
      mkdirSync(join(dir, 'generated'), { recursive: true });
      writeFileSync(join(dir, 'src.ts'), 'export const a = 1;\n');
      writeFileSync(join(dir, 'generated', 'schema.ts'), 'export const b = 2;\n');

      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1000, {
        excludePatterns: ['generated/**'],
      });
      expect(results.map((f) => f.filePath.split('/').pop())).toEqual(['src.ts']);
    });
  });

  it('**never reads a file the exclude list names**', async () => {
    await withTempDir(async (dir) => {
      writeFileSync(join(dir, 'app.ts'), 'export const a = 1;\n');
      writeFileSync(join(dir, 'bundle.ts'), 'export const b = 2;\n');

      const read: string[] = [];
      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1000, {
        excludePatterns: ['bundle.ts'],
        readSource: async (filePath) => {
          read.push(filePath.split('/').pop()!);
          return readFileSync(filePath, 'utf-8');
        },
      });
      expect(read).toEqual(['app.ts']);
      expect(results.map((f) => f.filePath.split('/').pop())).toEqual(['app.ts']);
    });
  });

  it('an exclusion wins over an inclusion that also matches', async () => {
    await withTempDir(async (dir) => {
      writeFileSync(join(dir, 'keep.kt'), 'class Keep\n');
      writeFileSync(join(dir, 'skip.kt'), 'class Skip\n');

      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1000, {
        includePatterns: ['**/*.kt'],
        excludePatterns: ['skip.kt'],
      });
      expect(results.map((f) => f.filePath.split('/').pop())).toEqual(['keep.kt']);
    });
  });

  it('honors gitignore directory and file patterns', async () => {
    await withTempDir(async (dir) => {
      mkdirSync(join(dir, 'ignored-dir'));
      writeFileSync(join(dir, '.gitignore'), 'ignored-dir/\nignored.ts\n');
      writeFileSync(join(dir, 'app.ts'), 'export const a = 1;\n');
      writeFileSync(join(dir, 'ignored.ts'), 'export const b = 2;\n');
      writeFileSync(join(dir, 'ignored-dir', 'deep.ts'), 'export const c = 3;\n');

      const results: DiscoveredFile[] = [];
      const patterns = parseGitignore(dir);
      await walkDirectory(dir, dir, results, patterns, 1024 * 1024, 1000);
      expect(results.map((f) => f.filePath.split('/').pop())).toEqual(['app.ts']);
    });
  });

  it('skips dotfiles, minified bundles, and declaration files', async () => {
    await withTempDir(async (dir) => {
      writeFileSync(join(dir, '.secret.ts'), 'export {};\n');
      writeFileSync(join(dir, 'lib.min.js'), 'minified\n');
      writeFileSync(join(dir, 'types.d.ts'), 'declare const x: number;\n');
      writeFileSync(join(dir, 'app.ts'), 'export const a = 1;\n');

      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1000);
      expect(results.map((f) => f.filePath.split('/').pop())).toEqual(['app.ts']);
    });
  });

  it('skips files with an unrecognized extension', async () => {
    await withTempDir(async (dir) => {
      writeFileSync(join(dir, 'data.bin'), 'binary-looking\n');
      writeFileSync(join(dir, 'app.ts'), 'export const a = 1;\n');

      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1000);
      expect(results.map((f) => f.filePath.split('/').pop())).toEqual(['app.ts']);
    });
  });

  it('respects the maxFileSize limit', async () => {
    await withTempDir(async (dir) => {
      writeFileSync(join(dir, 'small.ts'), 'x\n');
      writeFileSync(join(dir, 'big.ts'), 'export const veryLong = "0123456789".repeat(10);\n');

      const results: DiscoveredFile[] = [];
      // small.ts is 2 bytes; big.ts is much larger.
      await walkDirectory(dir, dir, results, [], 10, 1000);
      expect(results.map((f) => f.filePath.split('/').pop())).toEqual(['small.ts']);
    });
  });

  it('respects the maxFiles limit', async () => {
    await withTempDir(async (dir) => {
      writeFileSync(join(dir, 'a.ts'), 'export {};\n');
      writeFileSync(join(dir, 'b.ts'), 'export {};\n');
      writeFileSync(join(dir, 'c.ts'), 'export {};\n');

      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1);
      expect(results.length).toBe(1);
    });
  });

  it('skips files that cannot be read, and keeps the readable sibling', async () => {
    await withTempDir(async (dir) => {
      writeFileSync(join(dir, 'locked.ts'), 'export const secret = 1;\n');
      writeFileSync(join(dir, 'app.ts'), 'export const a = 1;\n');

      // **`chmod 000` is not a test: root reads the file anyway**, so the assertion used to pass on a developer
      // machine and fail in a container that runs as root - the same source, two answers. The failure is the
      // subject, not the permission bits, so it comes from the reader seam and the EACCES the OS would have
      // produced is spelled out here.
      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1000, {
        readSource: async (filePath) => {
          if (filePath.endsWith('locked.ts')) throw new Error('EACCES: permission denied');
          return readFileSync(filePath, 'utf-8');
        },
      });

      expect(results.map((f) => f.filePath.split('/').pop())).toEqual(['app.ts']);
    });
  });

  it('reads a PDF through the byte path and drops one with no recoverable text', async () => {
    await withTempDir(async (dir) => {
      writeFileSync(join(dir, 'blank.pdf'), 'not really a pdf');
      writeFileSync(join(dir, 'notes.ts'), 'export const a = 1;\n');

      const read: string[] = [];
      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1000, {
        readSource: async (filePath, language) => {
          read.push(`${language}:${filePath.split('/').pop()}`);
          return language === 'pdf' ? '' : readFileSync(filePath, 'utf-8');
        },
      });

      // The PDF was read as a document and contributed nothing; the TypeScript file still arrived.
      expect(read).toEqual(['pdf:blank.pdf', 'typescript:notes.ts']);
      expect(results.map((f) => f.filePath.split('/').pop())).toEqual(['notes.ts']);
    });
  });

  it('counts a PDF that decodes to nothing in the walk report', async () => {
    await withTempDir(async (dir) => {
      writeFileSync(join(dir, 'blank.pdf'), 'not really a pdf');
      const report = { stoppedAtLimit: false, skippedOverSize: 0, skippedUnreadable: 0 };
      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1000, {
        readSource: async (_filePath, language) => (language === 'pdf' ? '' : 'export {};\n'),
        report,
      });
      expect(results).toEqual([]);
      expect(report.skippedUnreadable).toBe(1);
    });
  });

  it('returns immediately when the result set is already full', async () => {
    await withTempDir(async (dir) => {
      writeFileSync(join(dir, 'app.ts'), 'export const a = 1;\n');

      const preloaded: DiscoveredFile = {
        filePath: join(dir, 'preloaded.ts'),
        language: 'typescript',
        content: 'export {};\n',
        hash: 'x',
        size: 1,
      };
      const results: DiscoveredFile[] = [preloaded];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1);
      // The top-level maxFiles guard returns before scanning anything.
      expect(results).toEqual([preloaded]);
    });
  });

  it('skips symlinks (entries that are neither files nor directories)', async () => {
    await withTempDir(async (dir) => {
      writeFileSync(join(dir, 'app.ts'), 'export const a = 1;\n');
      symlinkSync(join(dir, 'app.ts'), join(dir, 'link.ts'));

      const results: DiscoveredFile[] = [];
      await walkDirectory(dir, dir, results, [], 1024 * 1024, 1000);
      expect(results.map((f) => f.filePath.split('/').pop())).toEqual(['app.ts']);
    });
  });
});

// ---------------------------------------------------------------------------
// captureTagToNodeLabel
// ---------------------------------------------------------------------------

describe('captureTagToNodeLabel', () => {
  const cases: Array<[string, string]> = [
    [CAPTURE_TAGS.FUNCTION_DEF, 'Function'],
    [CAPTURE_TAGS.FUNCTION_CALL, 'Function'],
    [CAPTURE_TAGS.METHOD_DEF, 'Method'],
    [CAPTURE_TAGS.METHOD_CALL, 'Method'],
    [CAPTURE_TAGS.CLASS_DEF, 'Class'],
    [CAPTURE_TAGS.INTERFACE_DEF, 'Interface'],
    [CAPTURE_TAGS.ENUM_DEF, 'Enum'],
    [CAPTURE_TAGS.TYPE_DEF, 'TypeAlias'],
    [CAPTURE_TAGS.VARIABLE_DEF, 'Variable'],
    [CAPTURE_TAGS.VARIABLE_ACCESS, 'Variable'],
    [CAPTURE_TAGS.CONSTANT_DEF, 'Variable'],
    [CAPTURE_TAGS.CONSTRUCTOR_DEF, 'Constructor'],
    [CAPTURE_TAGS.PROPERTY_DEF, 'Property'],
    [CAPTURE_TAGS.STRUCT_DEF, 'Struct'],
    [CAPTURE_TAGS.TRAIT_DEF, 'Trait'],
    [CAPTURE_TAGS.ROUTE_PATH, 'Route'],
    [CAPTURE_TAGS.ROUTE_METHOD, 'Route'],
    [CAPTURE_TAGS.COMPONENT_PROPS, 'Component'],
  ];

  it.each(cases)('maps %s to %s', (tag, label) => {
    expect(captureTagToNodeLabel(tag)).toBe(label);
  });

  it('falls back to Variable for an unmapped tag', () => {
    expect(captureTagToNodeLabel(CAPTURE_TAGS.DECORATOR)).toBe('Variable');
    expect(captureTagToNodeLabel('unknown.tag')).toBe('Variable');
  });
});

// ---------------------------------------------------------------------------
// captureTagToReferenceKind
// ---------------------------------------------------------------------------

describe('captureTagToReferenceKind', () => {
  const cases: Array<[string, string]> = [
    [CAPTURE_TAGS.FUNCTION_CALL, 'call'],
    [CAPTURE_TAGS.METHOD_CALL, 'call'],
    [CAPTURE_TAGS.IMPORT, 'import'],
    [CAPTURE_TAGS.IMPORT_NAMED, 'import'],
    [CAPTURE_TAGS.IMPORT_DEFAULT, 'import'],
    [CAPTURE_TAGS.IMPORT_WILDCARD, 'import'],
    [CAPTURE_TAGS.TYPE_REFERENCE, 'type'],
    [CAPTURE_TAGS.VARIABLE_ACCESS, 'access'],
  ];

  it.each(cases)('maps %s to %s', (tag, kind) => {
    expect(captureTagToReferenceKind(tag)).toBe(kind);
  });

  it('falls back to call for an unmapped tag', () => {
    expect(captureTagToReferenceKind(CAPTURE_TAGS.NEW_EXPRESSION)).toBe('call');
    expect(captureTagToReferenceKind('unknown.tag')).toBe('call');
  });
});

// ---------------------------------------------------------------------------
// groupCaptures
// ---------------------------------------------------------------------------

describe('groupCaptures', () => {
  it('returns empty collections for no captures', () => {
    const { symbols, references, scopeTree } = groupCaptures([], '/app/src/a.ts');
    expect(symbols).toEqual([]);
    expect(references).toEqual([]);
    expect(scopeTree.name).toBe('a.ts');
    expect(scopeTree.kind).toBe('File');
    expect(scopeTree.endLine).toBe(1);
  });

  it('converts a definition capture into a symbol', () => {
    const { symbols, references } = groupCaptures(
      [
        makeCapture(CAPTURE_TAGS.FUNCTION_DEF, {
          name: 'doWork',
          startLine: 10,
          endLine: 30,
          properties: { signature: 'doWork(x)', returnType: 'Result', docstring: 'Docs' },
        }),
      ],
      '/app/src/a.ts',
    );
    expect(references).toEqual([]);
    expect(symbols).toHaveLength(1);
    const s = symbols[0]!;
    expect(s.name).toBe('doWork');
    expect(s.kind).toBe('Function');
    expect(s.qualifiedName).toBe('file:/app/src/a.ts:doWork');
    expect(s.signature).toBe('doWork(x)');
    expect(s.returnType).toBe('Result');
    expect(s.docstring).toBe('Docs');
    expect(s.properties).toEqual({
      signature: 'doWork(x)',
      returnType: 'Result',
      docstring: 'Docs',
    });
  });

  it('falls back to capture.text when name is absent', () => {
    const { symbols } = groupCaptures(
      [makeCapture(CAPTURE_TAGS.CLASS_DEF, { text: 'MyClass', endLine: 5 })],
      '/app/src/a.ts',
    );
    expect(symbols[0]!.name).toBe('MyClass');
    expect(symbols[0]!.qualifiedName).toBe('file:/app/src/a.ts:MyClass');
  });

  it('prefixes the qualified name with containerName', () => {
    const { symbols } = groupCaptures(
      [makeCapture(CAPTURE_TAGS.METHOD_DEF, { name: 'run', containerName: 'MyClass', endLine: 3 })],
      '/app/src/a.ts',
    );
    expect(symbols[0]!.qualifiedName).toBe('MyClass.run');
    expect(symbols[0]!.containerName).toBe('MyClass');
  });

  it('converts reference captures into reference sites', () => {
    const { symbols, references } = groupCaptures(
      [
        makeCapture(CAPTURE_TAGS.FUNCTION_CALL, { name: 'target', startLine: 7 }),
        makeCapture(CAPTURE_TAGS.TYPE_REFERENCE, { text: 'Foo' }),
      ],
      '/app/src/a.ts',
    );
    expect(symbols).toEqual([]);
    expect(references).toHaveLength(2);
    expect(references[0]).toEqual({
      sourceFile: '/app/src/a.ts',
      sourceLine: 7,
      sourceColumn: 0,
      targetName: 'target',
      referenceKind: 'call',
    });
    expect(references[1]!.targetName).toBe('Foo');
    expect(references[1]!.referenceKind).toBe('type');
  });

  it('ignores captures that are neither definitions nor references', () => {
    const { symbols, references } = groupCaptures(
      [makeCapture(CAPTURE_TAGS.DECORATOR, { name: 'inject' })],
      '/app/src/a.ts',
    );
    expect(symbols).toEqual([]);
    expect(references).toEqual([]);
  });

  it('builds a scope tree reflecting discovered symbols', () => {
    const { scopeTree } = groupCaptures(
      [makeCapture(CAPTURE_TAGS.FUNCTION_DEF, { name: 'doWork', endLine: 30 })],
      '/app/src/a.ts',
    );
    expect(scopeTree.endLine).toBe(30);
    expect(scopeTree.children).toHaveLength(1);
    expect(scopeTree.symbols).toEqual(['file:/app/src/a.ts:doWork']);
  });
});

// ---------------------------------------------------------------------------
// providerLoaders / getOrLoadProvider
// ---------------------------------------------------------------------------

describe('getOrLoadProvider', () => {
  // **The list is the union itself, not a copy of it**, because a copy drifts: `xml` was a provider with no entry in
  // the loader map for a whole release, and this case's hardcoded array would have kept agreeing with the copy.
  it('registers a loader for every supported language that has a parser', () => {
    // **`pdf` is the one language without a loader**, and it is not an omission: a PDF is decoded to text in
    // `walkDirectory` (`pdf-text.ts` reads its content streams) and handed to the later phases as text, so there is no
    // grammar to load. **Every other language in the union must have one** - `xml` did not, for a whole release.
    const parserless = new Set(['pdf']);
    expect(Object.keys(providerLoaders).sort()).toEqual(
      SUPPORTED_LANGUAGES.filter((language) => !parserless.has(language)).sort(),
    );
  });

  it('loads a provider for every supported language', async () => {
    const languages = Object.keys(providerLoaders);
    for (const language of languages) {
      const provider = await getOrLoadProvider(language);
      expect(provider, `provider for ${language}`).not.toBeNull();
      expect(typeof provider!.parse).toBe('function');
    }
  }, 120_000);

  it('returns the same cached instance on a second load', async () => {
    const first = await getOrLoadProvider('typescript');
    const second = await getOrLoadProvider('typescript');
    expect(second).toBe(first);
  });

  it('returns null for an unknown language', async () => {
    expect(await getOrLoadProvider('nosuch-language')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// simpleHash
// ---------------------------------------------------------------------------

describe('simpleHash', () => {
  it('is deterministic and non-negative', () => {
    expect(simpleHash('abc', 0)).toBe(simpleHash('abc', 0));
    expect(simpleHash('abc', 0)).toBeGreaterThanOrEqual(0);
  });

  it('is sensitive to the seed', () => {
    expect(simpleHash('abc', 0)).not.toBe(simpleHash('abc', 5381));
  });
});

// ---------------------------------------------------------------------------
// resolveImportPath
// ---------------------------------------------------------------------------

describe('resolveImportPath', () => {
  it('resolves a relative import to an existing file', async () => {
    await withTempDir((dir) => {
      mkdirSync(join(dir, 'src'));
      writeFileSync(join(dir, 'src', 'app.ts'), 'export {};\n');
      const source = join(dir, 'src', 'index.ts');
      expect(resolveImportPath('./app', source, dir)).toBe(join(dir, 'src', 'app.ts'));
    });
  });

  it('resolves a relative import to an index file', async () => {
    await withTempDir((dir) => {
      mkdirSync(join(dir, 'src', 'mod'), { recursive: true });
      writeFileSync(join(dir, 'src', 'mod', 'index.ts'), 'export {};\n');
      const source = join(dir, 'src', 'index.ts');
      expect(resolveImportPath('./mod', source, dir)).toBe(join(dir, 'src', 'mod', 'index.ts'));
    });
  });

  it('returns null for a relative import with no matching file', async () => {
    await withTempDir((dir) => {
      const source = join(dir, 'index.ts');
      expect(resolveImportPath('./missing', source, dir)).toBeNull();
    });
  });

  it('resolves a package import via its package.json main entry', async () => {
    await withTempDir((dir) => {
      mkdirSync(join(dir, 'node_modules', 'mypkg', 'lib'), { recursive: true });
      writeFileSync(join(dir, 'node_modules', 'mypkg', 'package.json'), '{"main":"lib/index.js"}');
      writeFileSync(join(dir, 'node_modules', 'mypkg', 'lib', 'index.js'), 'module.exports={};\n');
      expect(resolveImportPath('mypkg', join(dir, 'index.ts'), dir)).toBe(
        join(dir, 'node_modules', 'mypkg', 'lib', 'index.js'),
      );
    });
  });

  it('falls back to an index file when a package lacks package.json', async () => {
    await withTempDir((dir) => {
      mkdirSync(join(dir, 'node_modules', 'otherpkg'), { recursive: true });
      writeFileSync(join(dir, 'node_modules', 'otherpkg', 'index.js'), 'module.exports={};\n');
      expect(resolveImportPath('otherpkg', join(dir, 'index.ts'), dir)).toBe(
        join(dir, 'node_modules', 'otherpkg', 'index.js'),
      );
    });
  });

  it('resolves a package import via its exports map', async () => {
    await withTempDir((dir) => {
      mkdirSync(join(dir, 'node_modules', 'exppkg', 'lib'), { recursive: true });
      writeFileSync(
        join(dir, 'node_modules', 'exppkg', 'package.json'),
        '{"exports":{".":{"import":"lib/index.js"}}}',
      );
      writeFileSync(join(dir, 'node_modules', 'exppkg', 'lib', 'index.js'), 'module.exports={};\n');
      expect(resolveImportPath('exppkg', join(dir, 'index.ts'), dir)).toBe(
        join(dir, 'node_modules', 'exppkg', 'lib', 'index.js'),
      );
    });
  });

  it('falls back to index.js when package.json has no main or exports', async () => {
    await withTempDir((dir) => {
      mkdirSync(join(dir, 'node_modules', 'nomain'), { recursive: true });
      writeFileSync(join(dir, 'node_modules', 'nomain', 'package.json'), '{}');
      writeFileSync(join(dir, 'node_modules', 'nomain', 'index.js'), 'module.exports={};\n');
      expect(resolveImportPath('nomain', join(dir, 'index.ts'), dir)).toBe(
        join(dir, 'node_modules', 'nomain', 'index.js'),
      );
    });
  });

  it('falls through to index files when package.json main is missing', async () => {
    await withTempDir((dir) => {
      mkdirSync(join(dir, 'node_modules', 'badmain'), { recursive: true });
      writeFileSync(join(dir, 'node_modules', 'badmain', 'package.json'), '{"main":"missing.js"}');
      writeFileSync(join(dir, 'node_modules', 'badmain', 'index.ts'), 'export {};\n');
      expect(resolveImportPath('badmain', join(dir, 'index.ts'), dir)).toBe(
        join(dir, 'node_modules', 'badmain', 'index.ts'),
      );
    });
  });

  it('ignores a malformed package.json and falls back to index files', async () => {
    await withTempDir((dir) => {
      mkdirSync(join(dir, 'node_modules', 'badjson'), { recursive: true });
      writeFileSync(join(dir, 'node_modules', 'badjson', 'package.json'), '{ not valid json');
      writeFileSync(join(dir, 'node_modules', 'badjson', 'index.js'), 'module.exports={};\n');
      expect(resolveImportPath('badjson', join(dir, 'index.ts'), dir)).toBe(
        join(dir, 'node_modules', 'badjson', 'index.js'),
      );
    });
  });

  it('returns null for a package with a directory but no resolvable files', async () => {
    await withTempDir((dir) => {
      mkdirSync(join(dir, 'node_modules', 'emptypkg'), { recursive: true });
      expect(resolveImportPath('emptypkg', join(dir, 'index.ts'), dir)).toBeNull();
    });
  });

  it('returns null for a package import with no resolvable entry', async () => {
    await withTempDir((dir) => {
      expect(resolveImportPath('missingpkg', join(dir, 'index.ts'), dir)).toBeNull();
    });
  });
});

// Python's module syntax, which is not a path.
//
// **Measured on a real repository before this existed**: `crossFileDeps: 0` for `pallets/flask`, because `.helpers`
// was resolved as a filesystem path and `flask.helpers` was looked for in `node_modules`. **Zero import edges on a
// repository whose own modules import each other on almost every line** is the whole of "what does my change affect"
// being unanswerable.
describe('resolveImportPath — Python modules', () => {
  /** A miniature of `pallets/flask`: `src/flask/{__init__,app,helpers}.py` and a `tests` package beside it. */
  async function withFlaskTree(run: (dir: string) => void | Promise<void>): Promise<void> {
    await withTempDir(async (dir) => {
      mkdirSync(join(dir, 'src', 'flask', 'json'), { recursive: true });
      writeFileSync(join(dir, 'src', 'flask', '__init__.py'), '');
      writeFileSync(join(dir, 'src', 'flask', 'app.py'), 'from . import helpers\n');
      writeFileSync(join(dir, 'src', 'flask', 'helpers.py'), '');
      writeFileSync(join(dir, 'src', 'flask', 'json', '__init__.py'), '');
      await run(dir);
    });
  }

  it('resolves a relative dotted import to the module beside the importer', async () => {
    await withFlaskTree((dir) => {
      const source = join(dir, 'src', 'flask', 'app.py');
      expect(resolveImportPath('.helpers', source, dir)).toBe(
        join(dir, 'src', 'flask', 'helpers.py'),
      );
    });
  });

  it('resolves a relative import that names a package to its __init__.py', async () => {
    await withFlaskTree((dir) => {
      const source = join(dir, 'src', 'flask', 'app.py');
      expect(resolveImportPath('.json', source, dir)).toBe(
        join(dir, 'src', 'flask', 'json', '__init__.py'),
      );
    });
  });

  it('resolves `from . import x` to the importer’s own package', async () => {
    await withFlaskTree((dir) => {
      const source = join(dir, 'src', 'flask', 'app.py');
      expect(resolveImportPath('.', source, dir)).toBe(join(dir, 'src', 'flask', '__init__.py'));
    });
  });

  it('walks up a level for a two-dot import', async () => {
    await withFlaskTree((dir) => {
      writeFileSync(join(dir, 'src', 'common.py'), '');
      const source = join(dir, 'src', 'flask', 'app.py');
      expect(resolveImportPath('..common', source, dir)).toBe(join(dir, 'src', 'common.py'));
    });
  });

  it('resolves an absolute dotted import inside the importer’s own package', async () => {
    await withFlaskTree((dir) => {
      const source = join(dir, 'src', 'flask', 'app.py');
      // **Not `node_modules/flask`**, which is where the generic package branch looks for a name like this.
      expect(resolveImportPath('flask.helpers', source, dir)).toBe(
        join(dir, 'src', 'flask', 'helpers.py'),
      );
      expect(resolveImportPath('flask.json', source, dir)).toBe(
        join(dir, 'src', 'flask', 'json', '__init__.py'),
      );
    });
  });

  it('returns null for a module that is not on disk, rather than a path that does not exist', async () => {
    await withFlaskTree((dir) => {
      const source = join(dir, 'src', 'flask', 'app.py');
      expect(resolveImportPath('.nowhere', source, dir)).toBeNull();
      expect(resolveImportPath('flask.nowhere', source, dir)).toBeNull();
    });
  });

  it('resolves a Kotlin import to the .kt file, which is the same dotted path as Java', () => {
    // **`kotlinx.coroutines` indexed with zero IMPORTS edges** until this existed: the resolver matched `.java` sources
    // only, so a Kotlin repository had no dependency graph and change-impact had nothing to walk.
    const root = mkdtempSync(join(tmpdir(), 'ca-resolve-kt-'));
    mkdirSync(join(root, 'src', 'main', 'kotlin', 'kotlinx', 'coroutines'), { recursive: true });
    writeFileSync(
      join(root, 'src', 'main', 'kotlin', 'kotlinx', 'coroutines', 'MainDispatcherLoader.kt'),
      'package kotlinx.coroutines\nobject MainDispatcherLoader\n',
    );
    const importer = join(
      root,
      'src',
      'main',
      'kotlin',
      'kotlinx',
      'coroutines',
      'CoroutineContext.kt',
    );
    writeFileSync(
      importer,
      'package kotlinx.coroutines\nimport kotlinx.coroutines.MainDispatcherLoader\n',
    );

    expect(resolveImportPath('kotlinx.coroutines.MainDispatcherLoader', importer, root)).toBe(
      join(root, 'src', 'main', 'kotlin', 'kotlinx', 'coroutines', 'MainDispatcherLoader.kt'),
    );

    rmSync(root, { recursive: true, force: true });
  });

  it('resolves a Kotlin import of a top-level function to the file of the package that declares it', () => {
    // **`import okio.internal.commonReadByte` names a symbol, not a file**, and the shared source set lives in
    // `src/commonMain/kotlin` while the importer sits in `src/jvmMain/kotlin`: the package directory is searched across
    // every `src/<main|*Main>/kotlin` root of the module.
    const root = mkdtempSync(join(tmpdir(), 'ca-resolve-kt-symbol-'));
    mkdirSync(join(root, 'src', 'jvmMain', 'kotlin', 'okio', 'internal'), { recursive: true });
    mkdirSync(join(root, 'src', 'commonMain', 'kotlin', 'okio', 'internal'), { recursive: true });
    mkdirSync(join(root, 'src', 'resources'), { recursive: true });
    const importer = join(root, 'src', 'jvmMain', 'kotlin', 'okio', 'internal', 'Use.kt');
    writeFileSync(
      importer,
      'package okio.internal\nimport okio.internal.commonReadByte\nfun use() = commonReadByte()\n',
    );
    const helper = join(root, 'src', 'commonMain', 'kotlin', 'okio', 'internal', 'Buffer.kt');
    writeFileSync(helper, 'package okio.internal\ninternal fun commonReadByte(): Byte = 0\n');
    writeFileSync(
      join(root, 'src', 'commonMain', 'kotlin', 'okio', 'internal', 'Alpha.kt'),
      'package okio.internal\ninternal fun other(): Byte = 0\n',
    );

    expect(resolveImportPath('okio.internal.commonReadByte', importer, root)).toBe(helper);
    // A symbol no file declares stays unresolved.
    expect(resolveImportPath('okio.internal.noSuchFunction', importer, root)).toBeNull();

    // The importer outside a `src` tree anchors at the project root, whose `src` may be absent.
    const loose = join(root, 'Use.kt');
    writeFileSync(loose, 'import okio.internal.commonReadByte\n');
    expect(resolveImportPath('okio.internal.commonReadByte', loose, root)).toBe(helper);
    rmSync(root, { recursive: true, force: true });
  });

  it('anchors a Python absolute import at the project root when the importer is a root-level module', () => {
    const root = mkdtempSync(join(tmpdir(), 'ca-resolve-py-root-'));
    mkdirSync(join(root, 'flask'), { recursive: true });
    writeFileSync(join(root, 'flask', 'helpers.py'), 'def redirect():\n    return None\n');
    const importer = join(root, 'app.py');
    writeFileSync(importer, 'from flask.helpers import redirect\n');
    expect(resolveImportPath('flask.helpers', importer, root)).toBe(
      join(root, 'flask', 'helpers.py'),
    );
    rmSync(root, { recursive: true, force: true });
  });

  it('leaves the TypeScript convention untouched', async () => {
    // The Python branch is guarded by the importer's extension, so `./math.js` in a `.ts` file still means `math.ts`.
    await withTempDir((dir) => {
      mkdirSync(join(dir, 'src'));
      writeFileSync(join(dir, 'src', 'math.ts'), 'export const pi = 3;\n');
      const source = join(dir, 'src', 'index.ts');
      expect(resolveImportPath('./math.js', source, dir)).toBe(join(dir, 'src', 'math.ts'));
    });
  });

  // **An absolute import in a program that is not the library.**
  //
  // A checkout holds the library and the examples that run it. `examples/tutorial/tests/test_db.py` writes
  // `from flaskr.db import get_db`, and neither the importer's own package nor the repository root nor `src`/`lib`
  // contains `flaskr` - `examples/tutorial` does, because that is the directory on `sys.path` when the example runs.
  // Measured on `pallets/flask` 3.0.3, those imports resolved to **zero** files before the roots were read from the
  // project's own layout, and they are most of the repository's test suite.
  describe('the roots a project’s own layout declares', () => {
    async function withExampleTree(run: (dir: string) => void): Promise<void> {
      await withTempDir((dir) => {
        mkdirSync(join(dir, 'examples', 'tutorial', 'flaskr'), { recursive: true });
        mkdirSync(join(dir, 'examples', 'tutorial', 'tests'), { recursive: true });
        writeFileSync(join(dir, 'examples', 'tutorial', 'flaskr', '__init__.py'), '');
        writeFileSync(
          join(dir, 'examples', 'tutorial', 'flaskr', 'db.py'),
          'def get_db():\n  pass\n',
        );
        writeFileSync(
          join(dir, 'examples', 'tutorial', 'tests', 'test_db.py'),
          'from flaskr.db import get_db\n',
        );
        run(dir);
      });
    }

    it('resolves an absolute import through the root that provides it', async () => {
      await withExampleTree((dir) => {
        const source = join(dir, 'examples', 'tutorial', 'tests', 'test_db.py');
        const roots = buildPackageRoots(
          [
            join(dir, 'examples', 'tutorial', 'flaskr', '__init__.py'),
            join(dir, 'examples', 'tutorial', 'flaskr', 'db.py'),
            source,
          ],
          dir,
        );
        expect(resolveImportPath('flaskr.db', source, dir, roots)).toBe(
          join(dir, 'examples', 'tutorial', 'flaskr', 'db.py'),
        );
      });
    });

    it('resolves nothing without them, which is what the arm exists for', async () => {
      await withExampleTree((dir) => {
        const source = join(dir, 'examples', 'tutorial', 'tests', 'test_db.py');
        expect(resolveImportPath('flaskr.db', source, dir)).toBeNull();
      });
    });

    it('still prefers the importer’s own package over a declared root', async () => {
      // **Evidence in order**: the package the file already lives in is a statement, and a root list is an
      // inference about the layout. A project that declares a root for a name its own package also answers must get
      // the local one, which is what a sibling module imported from inside the package is.
      await withExampleTree((dir) => {
        writeFileSync(join(dir, 'examples', 'tutorial', 'flaskr', 'other.py'), '');
        const source = join(dir, 'examples', 'tutorial', 'flaskr', 'db.py');
        const roots = buildPackageRoots(
          [join(dir, 'examples', 'tutorial', 'flaskr', 'other.py')],
          dir,
        );
        expect(resolveImportPath('flaskr.other', source, dir, roots)).toBe(
          join(dir, 'examples', 'tutorial', 'flaskr', 'other.py'),
        );
      });
    });
  });
});
