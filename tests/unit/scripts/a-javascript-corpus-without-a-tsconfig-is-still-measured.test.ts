// **A checkout without a `tsconfig.json` is still a program, and a crashed competitor is not silence.**
//
// Preact ships only `jsconfig.json`; `ts-prune -p tsconfig.json` exited before printing a finding, which parsed as
// `0 findings` and let the local run look correct while CI's gate refused `competitorTotal 0` on the preact row. The
// temporary config covers the package's own JavaScript sources and is removed immediately after the run; a non-zero
// exit marker from `run` is now an error instead of an empty finding list.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
  assertCompetitorRan,
  competitorConfig,
} from '../../../scripts/lib/deadcode-competitor.mjs';

const scratch = mkdtempSync(join(tmpdir(), 'deadcode-competitor-'));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe('a JavaScript corpus without a tsconfig is measured through a temporary config', () => {
  it('writes an allowJs config that includes the package JS sources', () => {
    const repo = join(scratch, 'preact');
    mkdirSync(join(repo, 'src'), { recursive: true });
    writeFileSync(join(repo, 'src', 'index.js'), 'export function h() {}\n');

    const config = competitorConfig(repo, 'src', 'javascript');
    expect(config.configFile).toBe('.code-analyzer-dead-code.tsconfig.json');
    expect(config.temporary).toBe(join(repo, '.code-analyzer-dead-code.tsconfig.json'));
    expect(existsSync(config.temporary as string)).toBe(true);

    const parsed = JSON.parse(readFileSync(config.temporary as string, 'utf8')) as {
      compilerOptions: { allowJs: boolean; checkJs: boolean; noEmit: boolean; jsx: string };
      include: string[];
    };
    expect(parsed.compilerOptions).toMatchObject({
      allowJs: true,
      checkJs: false,
      noEmit: true,
      jsx: 'preserve',
    });
    expect(parsed.include).toEqual(['src/**/*.js', 'src/**/*.jsx', 'src/**/*.mjs', 'src/**/*.cjs']);
    rmSync(config.temporary as string);
  });

  it('leaves an existing tsconfig.json in charge', () => {
    const repo = join(scratch, 'with-config');
    mkdirSync(repo, { recursive: true });
    writeFileSync(join(repo, 'tsconfig.json'), '{}\n');
    const config = competitorConfig(repo, 'src', 'typescript');
    expect(config).toEqual({ configFile: 'tsconfig.json', temporary: undefined });
  });

  it('covers TypeScript extensions when a TypeScript checkout has no tsconfig', () => {
    const repo = join(scratch, 'ts-fallback');
    mkdirSync(repo, { recursive: true });
    const config = competitorConfig(repo, 'lib', 'typescript');
    const parsed = JSON.parse(readFileSync(config.temporary as string, 'utf8')) as {
      include: string[];
    };
    expect(parsed.include).toEqual(['lib/**/*.ts', 'lib/**/*.tsx', 'lib/**/*.mts', 'lib/**/*.cts']);
    rmSync(config.temporary as string);
  });
});

describe('a competitor that exited non-zero is not a competitor that found nothing', () => {
  it('throws with the exit marker and the captured output', () => {
    expect(() =>
      assertCompetitorRan('ts-prune', 'Error: Cannot find tsconfig.json\n<exit 1>'),
    ).toThrow(/ts-prune did not complete \(<exit 1>\)/);
  });

  it('accepts a normal finding list', () => {
    expect(() =>
      assertCompetitorRan('ts-prune', 'src/index.js:1 - render\nsrc/index.js:2 - hydrate\n'),
    ).not.toThrow();
  });

  it("accepts vulture's exit 3 for unused code when it is the allowed finding exit", () => {
    expect(() =>
      assertCompetitorRan('vulture', "a.py:1: unused function 'f' (60% confidence)\n<exit 3>", [3]),
    ).not.toThrow();
    expect(() => assertCompetitorRan('vulture', 'Traceback\n<exit 1>', [3])).toThrow(
      /did not complete \(<exit 1>\)/,
    );
  });
});
