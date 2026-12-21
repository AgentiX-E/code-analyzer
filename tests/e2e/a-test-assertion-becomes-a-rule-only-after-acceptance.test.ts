// @code-analyzer/verify — user story: a test assertion becomes a verification rule only after a
// reviewer accepts the candidate, and the accepted rule still depends on the source bytes.
//
// The story reads the eight SHA-pinned language fixtures from disk, discovers one candidate from
// each test file, proves an undecided/rejected candidate leaves the verdict at `holds`, accepts it
// explicitly and gets a grounded finding, then edits the TypeScript source so the back-edge is gone
// and proves the same accepted rule now holds. No mocked extractor and no CLI-only shortcut.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { deliverFormalVerdict } from '@code-analyzer/intelligence';
import { discoverInvariantCandidates, resolveCandidates } from '@code-analyzer/verify';
import { describe, expect, it } from 'vitest';

import type { FormalLanguage } from '@code-analyzer/intelligence';

const ROOT = resolve(__dirname, '../..');

const CASES: readonly {
  readonly lang: FormalLanguage;
  readonly ext: string;
  readonly test: string;
  readonly initial: string;
  readonly forbidden: string;
}[] = [
  {
    lang: 'typescript',
    ext: 'ts',
    test: 'forbids-done.test.ts',
    initial: 'idle',
    forbidden: 'done',
  },
  {
    lang: 'javascript',
    ext: 'js',
    test: 'forbids-done.test.js',
    initial: 'idle',
    forbidden: 'done',
  },
  { lang: 'java', ext: 'java', test: 'ForbidsDoneTest.java', initial: 'IDLE', forbidden: 'DONE' },
  {
    lang: 'python',
    ext: 'py',
    test: 'test_forbids_done.py',
    initial: 'IDLE',
    forbidden: 'DONE',
  },
  {
    lang: 'groovy',
    ext: 'groovy',
    test: 'ForbidsDoneSpec.groovy',
    initial: 'IDLE',
    forbidden: 'DONE',
  },
  { lang: 'kotlin', ext: 'kt', test: 'ForbidsDoneTest.kt', initial: 'IDLE', forbidden: 'DONE' },
  {
    lang: 'swift',
    ext: 'swift',
    test: 'ForbidsDoneTests.swift',
    initial: 'idle',
    forbidden: 'done',
  },
  { lang: 'arkts', ext: 'ets', test: 'ForbidsDone.test.ets', initial: 'IDLE', forbidden: 'DONE' },
];

function deliver(
  lang: FormalLanguage,
  sourceFile: string,
  source: string,
  initial: string,
  invariants: Parameters<typeof deliverFormalVerdict>[0]['invariants'],
) {
  return deliverFormalVerdict({
    machine: 'payment-flow',
    file: sourceFile,
    source,
    language: lang,
    initial,
    invariants,
    toolName: 'code-analyzer',
    toolVersion: '0.1.0',
    invariantSentences: {},
  });
}

describe('a test assertion becomes a verification rule only after explicit acceptance', () => {
  it('holds for undecided and rejected candidates and finds the grounded defect once accepted', () => {
    for (const row of CASES) {
      const sourceFile = `benchmarks/formal-fixtures/payment-double-charge.${row.ext}`;
      const testFile = `benchmarks/spec-fixtures/${row.test}`;
      const source = readFileSync(resolve(ROOT, sourceFile), 'utf8');
      const testSource = readFileSync(resolve(ROOT, testFile), 'utf8');
      const candidates = discoverInvariantCandidates({
        lang: row.lang,
        sourceFile,
        source,
        testFile,
        testSource,
      });
      expect(candidates, row.lang).toHaveLength(1);
      const [candidate] = candidates;
      expect(candidate?.testFile).toBe(testFile);
      expect(candidate?.invariant.forbidden).toEqual([row.forbidden]);

      const undecided = resolveCandidates(candidates, {});
      const rejected = resolveCandidates(candidates, { [candidate!.id]: 'rejected' });
      const accepted = resolveCandidates(candidates, { [candidate!.id]: 'accepted' });
      expect(undecided.invariants).toEqual([]);
      expect(rejected.invariants).toEqual([]);

      const before = deliver(row.lang, sourceFile, source, row.initial, undecided.invariants);
      const afterReject = deliver(row.lang, sourceFile, source, row.initial, rejected.invariants);
      expect(before.verdict.kind).toBe('holds');
      expect(before.sarif.runs[0]?.results).toEqual([]);
      expect(afterReject.verdict.kind).toBe('holds');

      const acceptedDelivery = deliver(
        row.lang,
        sourceFile,
        source,
        row.initial,
        accepted.invariants,
      );
      expect(acceptedDelivery.verdict.kind).toBe('confirmed-finding');
      if (acceptedDelivery.verdict.kind !== 'confirmed-finding') return;
      const violation = acceptedDelivery.verdict.violations.find(
        (item) => item.invariantId === candidate!.invariant.id,
      );
      expect(violation?.counterexample[0]).toBe(row.initial);
      expect(violation?.counterexample.at(-1)).toBe(row.forbidden);
      expect(acceptedDelivery.sarif.runs[0]?.results[0]?.ruleId).toBe(candidate!.invariant.id);
      expect(acceptedDelivery.report).toContain(row.forbidden);
    }
  });

  it('accepts a rule from a test file while still reading the real source bytes for the verdict', () => {
    const sourceFile = 'benchmarks/formal-fixtures/payment-double-charge.ts';
    const testFile = 'benchmarks/spec-fixtures/forbids-done.test.ts';
    const source = readFileSync(resolve(ROOT, sourceFile), 'utf8');
    const testSource = readFileSync(resolve(ROOT, testFile), 'utf8');
    const candidates = discoverInvariantCandidates({
      lang: 'typescript',
      sourceFile,
      source,
      testFile,
      testSource,
    });
    const accepted = resolveCandidates(candidates, { [candidates[0]!.id]: 'accepted' });
    expect(
      deliver('typescript', sourceFile, source, 'idle', accepted.invariants).verdict.kind,
    ).toBe('confirmed-finding');

    const repaired = source.replace(
      "case 'paying': this.state = 'done'; break;",
      "case 'paying': this.state = 'paying'; break;",
    );
    expect(repaired).not.toBe(source);
    const delivery = deliver('typescript', sourceFile, repaired, 'idle', accepted.invariants);
    expect(delivery.verdict.kind).toBe('holds');
    expect(delivery.sarif.runs[0]?.results).toEqual([]);
  });
});
