/**
 * **As a researcher, I run the competitor arm's self-check before any model or network is paid for.**
 * (capability #43)
 *
 * Both boards read a competitor's prose report through `scripts/lib/ocr-arm.mjs`; `run-martian-competitor.mjs
 * --self-check` proves that parser, the second competitor's parser and both merges against fixtures it writes itself.
 * The check runs with no API credential in the environment and leaves no candidate file behind.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const SCRIPT = join(ROOT, '.github', 'scripts', 'run-martian-competitor.mjs');
const AACR = join(ROOT, '.github', 'scripts', 'aacr-bench.mjs');
const PARSER = join(ROOT, 'scripts', 'lib', 'ocr-arm.mjs');

describe('one parser reads the competitor report for both boards and checks itself without a model', () => {
  it('proves both parsers and both merges with no credential and no network', () => {
    const {
      DEEPSEEK_API_KEY: _deepseek,
      ZHIPU_API_KEY: _zhipu,
      GITHUB_TOKEN: _github,
      ...bare
    } = process.env;
    const stdout = execFileSync(process.execPath, [SCRIPT, '--self-check'], {
      cwd: ROOT,
      env: bare,
      encoding: 'utf8',
    });
    expect(stdout).toContain(
      'MARTIAN-COMPETITOR self-check: both parsers, the merge and the candidate merge all hold',
    );
  });

  it('leaves no self-check candidate file behind in benchmarks', () => {
    const leftovers = readdirSync(join(ROOT, 'benchmarks')).filter((name) =>
      name.startsWith('.self-check-candidates-'),
    );
    expect(leftovers).toEqual([]);
  });

  it('is the one parser both boards import rather than a copy', () => {
    const martian = readFileSync(SCRIPT, 'utf8');
    const aacr = readFileSync(AACR, 'utf8');
    const parser = readFileSync(PARSER, 'utf8');
    expect(martian).toContain("from '../../scripts/lib/ocr-arm.mjs'");
    expect(martian).toContain('parseProseReport');
    expect(aacr).toContain("from '../../scripts/lib/ocr-arm.mjs'");
    expect(aacr).toContain('parseProseReport');
    // **The parser is defined once**: neither harness writes its own `function parseProseReport`.
    expect(martian).not.toMatch(/function\s+parseProseReport/u);
    expect(aacr).not.toMatch(/function\s+parseProseReport/u);
    expect(parser).toMatch(/export function parseProseReport\s*\(/u);
  });
});
