// **PMD's text report is the Java competitor's only output, and its separators are load-bearing.**
//
// PMD prints `path:line:\tUnusedPrivateMethod:\tAvoid unused private methods such as 'name(args)'.` — both the
// location and the rule end in a colon, and the message carries the generic signature of the overload. The first
// version split on the colons and parsed two real `convertField` findings on `JodaOrg/joda-time` as zero; these cases
// pin every shape the message takes and the exit code PMD uses when it has found something.

import { describe, expect, it } from 'vitest';

import {
  assertCompetitorRan,
  parsePmdFindings,
  pmdFindingName,
  pmdVersion,
} from '../../../scripts/lib/deadcode-competitor.mjs';

describe('a PMD finding is read from its own message', () => {
  it('takes the identifier before the first parenthesis', () => {
    expect(
      pmdFindingName(
        "Avoid unused private methods such as 'convertField(DateTimeField, HashMap<Object, Object>)'.",
      ),
    ).toBe('convertField');
    expect(pmdFindingName("Avoid unused private methods such as 'add(int, int)'.")).toBe('add');
  });

  it('accepts a bare name and refuses a message that names nothing', () => {
    expect(pmdFindingName("Avoid unused private methods such as 'reset'.")).toBe('reset');
    expect(pmdFindingName('Avoid unused private methods.')).toBeUndefined();
  });
});

describe('the text report is split on its tabs', () => {
  const report = [
    "src/main/java/org/joda/time/chrono/LimitChronology.java:272:\tUnusedPrivateMethod:\tAvoid unused private methods such as 'convertField(DateTimeField, HashMap<Object, Object>)'.",
    "src/main/java/org/joda/time/chrono/ZonedChronology.java:231:\tUnusedPrivateMethod:\tAvoid unused private methods such as 'convertField(DateTimeField, HashMap<Object, Object>)'.",
    "src/main/java/org/joda/time/Some.java:10:\tUnusedLocalVariable:\tAvoid unused local variables such as 'x'.",
    'not a finding line',
  ].join('\n');

  it('reads both locations and names, with the trailing colon stripped', () => {
    expect(parsePmdFindings(report)).toEqual([
      {
        file: 'src/main/java/org/joda/time/chrono/LimitChronology.java',
        line: 272,
        name: 'convertField',
      },
      {
        file: 'src/main/java/org/joda/time/chrono/ZonedChronology.java',
        line: 231,
        name: 'convertField',
      },
    ]);
  });

  it('reports nothing for an empty report or another rule', () => {
    expect(parsePmdFindings('')).toEqual([]);
    expect(parsePmdFindings('\n\n')).toEqual([]);
    expect(
      parsePmdFindings(
        "src/A.java:1:\tOtherRule:\tAvoid unused private methods such as 'secret()'.",
      ),
    ).toEqual([]);
  });

  it('reads the version out of the banner, not out of its artwork', () => {
    expect(pmdVersion('PMD 7.7.0 (2024-10-25T12:00:00Z)')).toBe('7.7.0');
    expect(pmdVersion('\n\u001b[1mPMD\u001b[0m 7.7.0\n')).toBe('7.7.0');
    expect(pmdVersion('no banner')).toBe('');
  });
});

describe("PMD's exit 4 is a finding list, not a crash", () => {
  it('accepts exit 4 when it is the allowed finding exit and refuses any other', () => {
    expect(() => assertCompetitorRan('pmd', 'src/A.java:1: finding\n<exit 4>', [4])).not.toThrow();
    expect(() => assertCompetitorRan('pmd', 'Exception in thread main\n<exit 1>', [4])).toThrow(
      /pmd did not complete \(<exit 1>\)/,
    );
  });
});
