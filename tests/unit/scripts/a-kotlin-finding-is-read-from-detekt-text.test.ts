// **detekt's plain-text report is the Kotlin competitor's only output, and its line order is the whole parser.**
//
// detekt prints `UnusedPrivateMember - [name] at <absolute path>:line:column - Signature=...`. The name sits in
// square brackets before the location and the location is absolute because `--base-path` does not rewrite the text
// report; the quality script relativizes it afterwards. These cases pin the rule filter, the name, the coordinates
// and the version banner, including the ANSI colour codes detekt emits when it thinks its output is a terminal.

import { describe, expect, it } from 'vitest';

import {
  assertCompetitorRan,
  detektVersion,
  parseDetektFindings,
} from '../../../scripts/lib/deadcode-competitor.mjs';

describe('a detekt finding is read from its UnusedPrivateMember line', () => {
  const report = [
    'UnusedPrivateMember - [secret] at /tmp/corpora/Exposed/src/main/kotlin/A.kt:8:15 - Signature=private fun secret()',
    'UnusedPrivateMember - [helper] at /tmp/corpora/Exposed/src/main/kotlin/B.kt:42:3 - Signature=fun helper(x: Int)',
    'UnusedPrivateProperty - [unused] at /tmp/corpora/Exposed/src/main/kotlin/C.kt:1:1 - Property unused is unused.',
    'UnusedPrivateMember - [] at /tmp/corpora/Exposed/src/main/kotlin/D.kt:2:2 - Signature=private fun ()',
    'a line that is not a finding',
  ].join('\n');

  it('keeps the rule, the bracketed name and the absolute location', () => {
    expect(parseDetektFindings(report)).toEqual([
      { file: '/tmp/corpora/Exposed/src/main/kotlin/A.kt', line: 8, name: 'secret' },
      { file: '/tmp/corpora/Exposed/src/main/kotlin/B.kt', line: 42, name: 'helper' },
    ]);
  });

  it('reports nothing for an empty report or another rule', () => {
    expect(parseDetektFindings('')).toEqual([]);
    expect(parseDetektFindings('\n\n')).toEqual([]);
    expect(
      parseDetektFindings(
        'ComplexMethod - [run] at /tmp/A.kt:1:1 - The function run is too complex.',
      ),
    ).toEqual([]);
  });

  it('reads the version out of the banner with colour codes stripped', () => {
    expect(detektVersion('1.23.8')).toBe('1.23.8');
    expect(detektVersion('\u001b[1m1.23.8\u001b[0m\n')).toBe('1.23.8');
    expect(detektVersion('no version here')).toBe('');
  });

  it('accepts exit 0 as detekt running to completion and refuses a crash', () => {
    expect(() => assertCompetitorRan('detekt', 'ok\n<exit 0>', [0])).not.toThrow();
    expect(() => assertCompetitorRan('detekt', 'Exception in thread main\n<exit 1>', [0])).toThrow(
      /detekt did not complete \(<exit 1>\)/,
    );
  });
});
