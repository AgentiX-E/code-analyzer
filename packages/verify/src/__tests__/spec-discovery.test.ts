import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  discoverInvariantCandidates,
  resolveCandidates,
  type CandidateDecision,
  type InvariantCandidate,
} from '../index.js';

import type { FormalLanguage } from '@code-analyzer/intelligence';

const ROOT = resolve(__dirname, '../../../..');

const LANGS: readonly {
  readonly lang: FormalLanguage;
  readonly sourceExt: string;
  readonly testFile: string;
  readonly state: string;
}[] = [
  { lang: 'typescript', sourceExt: 'ts', testFile: 'forbids-done.test.ts', state: 'done' },
  { lang: 'javascript', sourceExt: 'js', testFile: 'forbids-done.test.js', state: 'done' },
  { lang: 'java', sourceExt: 'java', testFile: 'ForbidsDoneTest.java', state: 'DONE' },
  { lang: 'python', sourceExt: 'py', testFile: 'test_forbids_done.py', state: 'DONE' },
  { lang: 'groovy', sourceExt: 'groovy', testFile: 'ForbidsDoneSpec.groovy', state: 'DONE' },
  { lang: 'kotlin', sourceExt: 'kt', testFile: 'ForbidsDoneTest.kt', state: 'DONE' },
  { lang: 'swift', sourceExt: 'swift', testFile: 'ForbidsDoneTests.swift', state: 'done' },
  { lang: 'arkts', sourceExt: 'ets', testFile: 'ForbidsDone.test.ets', state: 'DONE' },
];

const SOURCE_EXT: Readonly<Record<FormalLanguage, string>> = {
  typescript: 'ts',
  javascript: 'js',
  java: 'java',
  python: 'py',
  groovy: 'groovy',
  kotlin: 'kt',
  swift: 'swift',
  arkts: 'ets',
};

function discover(lang: FormalLanguage, testSource: string): readonly InvariantCandidate[] {
  const ext = SOURCE_EXT[lang];
  return discoverInvariantCandidates({
    lang,
    sourceFile: `payment.${ext}`,
    source: readFileSync(
      resolve(ROOT, `benchmarks/formal-fixtures/payment-double-charge.${ext}`),
      'utf8',
    ),
    testFile: 'test.ts',
    testSource,
  });
}

describe('invariant candidates from explicit test assertions', () => {
  it('maps negative assertions for all eight checked languages to canonical machine states', () => {
    for (const row of LANGS) {
      const source = readFileSync(
        resolve(ROOT, `benchmarks/formal-fixtures/payment-double-charge.${row.sourceExt}`),
        'utf8',
      );
      const testSource = readFileSync(
        resolve(ROOT, `benchmarks/spec-fixtures/${row.testFile}`),
        'utf8',
      );
      const candidates = discoverInvariantCandidates({
        lang: row.lang,
        sourceFile: `payment.${row.sourceExt}`,
        source,
        testFile: row.testFile,
        testSource,
      });
      expect(candidates, row.lang).toHaveLength(1);
      const [candidate] = candidates;
      expect(candidate?.lang).toBe(row.lang);
      expect(candidate?.line).toBeGreaterThan(0);
      expect(candidate?.anchor).toContain(row.state === 'done' ? 'done' : 'DONE');
      expect(candidate?.invariant.forbidden).toEqual([row.state]);
      expect(candidate?.id).toMatch(/^[0-9a-f]{16}$/);
      expect(candidate?.invariant.id).toBe(`Inv-${candidate?.id.slice(0, 12)}`);
    }
  });

  it('supports every accepted assertion grammar and ignores comments', () => {
    const tsLines = [
      '',
      '// expect(payment.state).not.toBe("done")',
      '# expect(payment.state).not.toBe("done")',
      '* expect(payment.state).not.toBe("done")',
      '/* expect(payment.state).not.toBe("done") */',
      'const ok = expect(payment.state).not.toEqual(`done`);',
      "expect(payment.state).not.toBe('done');",
      'assert notAStateLine;',
    ].join('\n');
    expect(discover('typescript', tsLines).map((c) => c.invariant.forbidden[0])).toEqual([
      'done',
      'done',
    ]);
    expect(discover('javascript', tsLines)).toHaveLength(2);
    expect(discover('arkts', tsLines)).toHaveLength(2);
    expect(discover('typescript', 'assert.notEqual(payment.state, "done");')).toHaveLength(1);
    expect(discover('javascript', 'assert.notStrictEqual(payment.state, "done");')).toHaveLength(1);
    expect(
      discover('swift', 'XCTAssertNotEqual(PayState.done, payment.currentState)'),
    ).toHaveLength(1);
    expect(discover('python', 'assert payment.state != "done" # trailing comment')).toHaveLength(1);
    expect(discover('groovy', "assert payment.state != 'done'")).toHaveLength(1);
    expect(discover('java', 'assertNotEquals("DONE", payment.state);')).toHaveLength(1);
    expect(discover('kotlin', 'assertNotEquals(PayState.DONE, payment.state);')).toHaveLength(1);
  });

  it('supports Hamcrest, AssertJ, unittest and Spock assertion forms', () => {
    expect(discover('java', 'assertThat(payment.state, not(equalTo("DONE")));')).toHaveLength(1);
    expect(
      discover('kotlin', 'assertThat(payment.state).isNotEqualTo(PayState.DONE);'),
    ).toHaveLength(1);
    expect(discover('java', 'assertThat(payment.state).isNotEqualTo(PayState.DONE);')).toHaveLength(
      1,
    );
    expect(discover('python', 'assertNotEqual(payment.state, "DONE")')).toHaveLength(1);
    expect(discover('python', 'assertNotEqual(payment.state)')).toEqual([]);

    const rejected = [
      'assertThat(payment.state, equalTo("DONE"));',
      'assertThat(payment.state, not(equalTo("DONE"',
      'assertThat(value, not(equalTo("DONE")));',
      'assertThat(value).isNotEqualTo("DONE");',
      'assertThat(payment.state',
      'assertThat(payment.state).isEqualTo("DONE");',
      'assertThat(payment.state).isNotEqualTo(123);',
    ].join('\n');
    expect(discover('java', rejected)).toEqual([]);
    expect(discover('kotlin', rejected)).toEqual([]);
    expect(
      discover('java', 'assertThat(payment.state).isNotEqualTo(PayState.DONE, "msg");'),
    ).toEqual([]);

    const spock = [
      'def "never completes"() {',
      '  given:',
      '  const ok = expect(payment.state).not.toBe("done")',
      '  assert payment.state != "done"',
      '  then:',
      '  payment.state != "done"',
      '  and:',
      '  other != "done"',
      '  when:',
      '  payment.state != "done"',
      '  and:',
      '  payment.state != "done"',
      '}',
    ].join('\n');
    const groovy = discover('groovy', spock);
    expect(groovy.map((candidate) => candidate.line)).toEqual([4, 6]);
    expect(discover('groovy', 'payment.state != "done"')).toEqual([]);
  });

  it('ignores non-state receivers, unknown states, malformed calls and unknown languages', () => {
    const malformed = [
      'expect(value).not.toBe("done");',
      'expect(payment.state).not.toBe(123);',
      'expect(payment.state).not.toBe("done);',
      'assert.notStrictEqual(payment.state);',
      'assert.notStrictEqual(payment.state, x);',
      'assert.notStrictEqual(payment.state, PayState.DONE, "extra");',
      'assert.notStrictEqual(payment.state, other.state);',
      'assertNotEquals(payment.state, PayState.DONE',
      'assertNotEquals(payment.state, PayState.DONE, "msg");',
      'assertNotEquals(payment.state, other.state);',
      'assertNotEqualsIgnoringCase(payment.state, "DONE");',
      'XCTAssertNotEqual(payment.state, "done"',
      'XCTAssertNotEqual(payment.state, other.state);',
      'assert payment.state == "done"',
      'assert other != "done"',
      'assert payment.state != "unclosed',
      'expect(payment.state).not.toBe("ghost");',
      'const nothing = 1;',
    ].join('\n');
    expect(discover('typescript', malformed)).toEqual([]);
    expect(discover('typescript', 'payment.state.not.toBe("done");')).toHaveLength(1);
    expect(discover('java', malformed)).toEqual([]);
    expect(discover('kotlin', malformed)).toEqual([]);
    expect(discover('swift', malformed)).toEqual([]);
    expect(discover('python', malformed)).toEqual([]);
    expect(discover('groovy', malformed)).toEqual([]);

    const noMachine = discoverInvariantCandidates({
      lang: 'typescript',
      sourceFile: 'empty.ts',
      source: '// no transitions\n',
      testFile: 'test.ts',
      testSource: 'expect(payment.state).not.toBe("done");',
    });
    expect(noMachine).toEqual([]);

    expect(() =>
      discoverInvariantCandidates({
        lang: 'rust' as FormalLanguage,
        sourceFile: 'x.rs',
        source: '',
        testFile: 'x.test.ts',
        testSource: '',
      }),
    ).toThrow(/unsupported spec discovery language/);
  });

  it('requires explicit acceptance: undecided and rejected candidates never become invariants', () => {
    const [candidate] = discover('typescript', 'expect(payment.state).not.toBe("done");');
    expect(candidate).toBeDefined();
    const candidates = [candidate!];

    expect(resolveCandidates(candidates, {})).toMatchObject({
      accepted: [],
      rejected: [],
      undecided: [candidate],
      invariants: [],
    });
    expect(resolveCandidates(candidates, { [candidate!.id]: 'rejected' })).toMatchObject({
      accepted: [],
      rejected: [candidate],
      undecided: [],
      invariants: [],
    });
    const accepted = resolveCandidates(candidates, { [candidate!.id]: 'accepted' });
    expect(accepted.accepted).toEqual(candidates);
    expect(accepted.invariants).toEqual([candidate!.invariant]);
  });

  it('rejects duplicate candidates, unknown ids and decisions outside the vocabulary', () => {
    const [candidate] = discover('typescript', 'expect(payment.state).not.toBe("done");');
    expect(() => resolveCandidates([candidate!, candidate!], {})).toThrow(/duplicate candidate id/);
    expect(() => resolveCandidates([candidate!], { 'missing-id': 'accepted' })).toThrow(
      /unknown candidate/,
    );
    expect(() =>
      resolveCandidates([candidate!], { [candidate!.id]: 'maybe' as CandidateDecision }),
    ).toThrow(/must be 'accepted' or 'rejected'/);
  });
});
