// **An include list scopes the walk, and the scoped file is never opened.**
//
// The end-to-end case `kotlin-question-in-a-java-checkout` proves the whole pipeline answers a Kotlin question over a
// checkout that is mostly Java and leaves the Java out of the graph. The rule underneath is one walk: the include and
// exclude globs are applied **before** a file is read, so a checkout that asks about its Kotlin files pays for those
// files and not for the repository. That is a unit statement about `walkDirectory`, and it is written here because the
// end-to-end fixture holds forty Java files where a regression could hide inside the other thirty-nine.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { getDefaultConfig } from '../../packages/core/src/config/defaults.js';
import { walkDirectory } from '../../packages/analyzer/src/pipeline/phase-helpers.js';

import type { WalkReport } from '../../packages/analyzer/src/pipeline/phase-helpers.js';
import type { DiscoveredFile } from '../../packages/shared/src/index.js';

const ROOT = mkdtempSync(join(tmpdir(), 'code-analyzer-include-scope-'));
afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

const KOTLIN = [
  'package com.example',
  '',
  'class RetryPolicy {',
  '  fun allow(): Boolean = true',
  '}',
  '',
].join('\n');
const JAVA = ['package com.example;', '', 'class Service {', '  void send() { }', '}', ''].join(
  '\n',
);

function write(relativePath: string, text: string): void {
  const full = join(ROOT, relativePath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

write('src/main/kotlin/RetryPolicy.kt', KOTLIN);
write('src/main/kotlin/RequestSender.kt', KOTLIN.replace('RetryPolicy', 'RequestSender'));
write('src/main/java/Service.java', JAVA);
write('src/main/java/Registry.java', JAVA.replace('Service', 'Registry'));
write('LICENSE', 'Apache-2.0\n');

/** Walk the fixture, recording every file the walk actually asked to read. */
async function walk(options: {
  includePatterns?: readonly string[];
  excludePatterns?: readonly string[];
}): Promise<{ files: string[]; read: string[]; report: WalkReport }> {
  const results: DiscoveredFile[] = [];
  const read: string[] = [];
  const report: WalkReport = { stoppedAtLimit: false, skippedOverSize: 0, skippedUnreadable: 0 };
  await walkDirectory(ROOT, ROOT, results, [], 1024 * 1024, 500, {
    ...options,
    report,
    readSource: (filePath) => {
      read.push(filePath);
      return Promise.resolve('');
    },
  });
  return {
    files: results.map((file) => file.filePath.slice(ROOT.length + 1)).sort(),
    read: read.map((filePath) => filePath.slice(ROOT.length + 1)).sort(),
    report,
  };
}

describe('the include list is what the analysis sees', () => {
  it('discovers both languages when the list is empty, which is the default configuration', async () => {
    expect(getDefaultConfig().includePatterns).toEqual([]);
    const { files } = await walk({ includePatterns: [] });
    expect(files).toEqual([
      'src/main/java/Registry.java',
      'src/main/java/Service.java',
      'src/main/kotlin/RequestSender.kt',
      'src/main/kotlin/RetryPolicy.kt',
    ]);
  });

  it('scopes the walk to the Kotlin tree and never reads the Java files', async () => {
    const { files, read } = await walk({ includePatterns: ['src/main/kotlin/**'] });
    expect(files).toEqual(['src/main/kotlin/RequestSender.kt', 'src/main/kotlin/RetryPolicy.kt']);
    expect(read).toEqual(files);
    expect(read.some((file) => file.endsWith('.java'))).toBe(false);
  });

  it('applies an exclusion ahead of an inclusion that also matches', async () => {
    const { files, read } = await walk({
      includePatterns: ['**/*.kt'],
      excludePatterns: ['**/RequestSender.kt'],
    });
    expect(files).toEqual(['src/main/kotlin/RetryPolicy.kt']);
    expect(read).toEqual(files);
  });

  it('leaves a file that is not a supported language out of the walk without reading it', async () => {
    const { files, read } = await walk({ includePatterns: [] });
    expect(files).not.toContain('LICENSE');
    expect(read).not.toContain('LICENSE');
  });
});
