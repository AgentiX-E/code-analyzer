/**
 * **As a maintainer, I run the context-economy conformance check and read the page it draws.**
 *
 * The unit suite exercises the pure contract. This case does what a person does: runs the committed conformance CLI
 * against the versioned corpus, reads the expectation and the record, checks that the page is a pure function of the
 * record, and checks that both a tampered expectation and a hand-edited page are refused by `--check`.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  checkConformance,
  expectFor,
  INVARIANT_CASE_IDS,
  type ContextEconomyCorpus,
  type ContextEconomyExpectation,
} from '../../scripts/context-economy-conformance.js';

const ROOT = resolve(import.meta.dirname, '../..');
const CORPUS_PATH = resolve(ROOT, 'conformance/context-economy/corpus.json');
const EXPECTED_PATH = resolve(ROOT, 'conformance/context-economy/expected.v1.json');
const RECORD_PATH = resolve(ROOT, 'benchmarks/context-economy-conformance.json');
const PAGE_PATH = resolve(ROOT, 'docs/context-economy.html');

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

function runConformance(args: readonly string[]): string {
  return execFileSync(
    resolve(ROOT, 'node_modules/.bin/tsx'),
    ['scripts/context-economy-conformance.ts', ...args],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
    },
  );
}

describe('the context-economy conformance corpus is a versioned contract', () => {
  it('reproduces the committed expectation and record through the CLI and through the checker', () => {
    const corpus = readJson<ContextEconomyCorpus>(CORPUS_PATH);
    const expected = readJson<ContextEconomyExpectation>(EXPECTED_PATH);
    const record = readJson<Record<string, unknown>>(RECORD_PATH);

    expect(checkConformance(corpus, expected)).toEqual([]);
    expect(expectFor(corpus).cases).toHaveLength(corpus.cases.length);
    expect(expected.version).toBe(corpus.version);

    const output = runConformance(['--check']);
    expect(output).toContain('CONTEXT-ECONOMY ok');
    expect(output).toContain(`${String(corpus.cases.length)} cases`);
    expect(output).toContain('8 invariants');

    // **Every invariant names at least one corpus case, and no name points at a case the corpus lacks.**
    const ids = new Set(corpus.cases.map((entry) => entry.id));
    for (const list of Object.values(INVARIANT_CASE_IDS)) {
      expect(list.length).toBeGreaterThan(0);
      for (const id of list) expect(ids.has(id), id).toBe(true);
    }
    const recordInvariants = record['invariants'] as unknown[];
    expect(recordInvariants).toHaveLength(8);
    const summary = record['summary'] as Record<string, number>;
    expect(summary['cases']).toBe(corpus.cases.length);
    expect(summary['projectedCases']).toBe(3);
    expect(summary['fallbackCases']).toBe(9);
  });

  it('refuses a tampered expectation and a hand-edited page instead of agreeing with them', () => {
    const corpus = readJson<ContextEconomyCorpus>(CORPUS_PATH);
    const expected = readJson<ContextEconomyExpectation>(EXPECTED_PATH);
    const tampered = structuredClone(expected);
    const first = tampered.cases[0] as Record<string, unknown>;
    first['reason'] = 'something-else';
    const problems = checkConformance(corpus, tampered);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems[0]).toContain('reason');

    const dir = mkdtempSync(join(tmpdir(), 'context-economy-e2e-'));
    // The CLI reads the committed expectation, so the tampering that can be exercised end to end is a hand-edited page.
    const record = readJson<Record<string, unknown>>(RECORD_PATH);
    const page = join(dir, 'page.html');
    execFileSync(
      'node',
      ['scripts/context-economy-page.mjs', '--from', RECORD_PATH, '--out', page],
      {
        cwd: ROOT,
        encoding: 'utf8',
      },
    );
    const drawn = readFileSync(page, 'utf8');
    expect(drawn).toBe(readFileSync(PAGE_PATH, 'utf8'));
    expect(drawn).toContain('Context economy');
    expect(drawn).toContain('capability-register.html');
    expect(drawn).toContain('copied-spans');
    expect(drawn).toContain('spans-mismatch');
    expect(drawn).toContain(String(record['version']));

    writeFileSync(page, `${drawn}\n<!-- edited -->\n`);
    expect(() =>
      execFileSync(
        'node',
        ['scripts/context-economy-page.mjs', '--from', RECORD_PATH, '--out', page, '--check'],
        { cwd: ROOT, encoding: 'utf8' },
      ),
    ).toThrow();
  });
});
