// **CodeNarc's plain-text report is the Groovy competitor's output, and its file grouping is the parser's contract.**
//
// CodeNarc prints `File: <path relative to -basedir>` once and then one indented `Violation:` line per finding. The
// method name lives in the message (`The method NAME is not used within FILE.groovy`), because `Src=[…]` is truncated
// to the signature's first line. These cases pin the file association, the rule filter, the coordinates and the
// version footer — including a finding outside any `File:` section, which belongs to no file and is not parsed.

import { describe, expect, it } from 'vitest';

import {
  assertCompetitorRan,
  codeNarcVersion,
  parseCodeNarcFindings,
} from '../../../scripts/lib/deadcode-competitor.mjs';

describe('a Groovy finding is read from CodeNarc text under its File header', () => {
  const report = [
    'CodeNarc Report - Dec 29, 2026, 8:41:09 AM',
    '',
    'Summary: TotalFiles=9 FilesWithViolations=1 P1=0 P2=2 P3=0',
    '',
    'File: org/apache/groovy/ginq/provider/collection/GinqAstWalker.groovy',
    '    Violation: Rule=UnusedPrivateMethod P=2 Line=1129 Msg=[The method putMetaDataMethodCall is not used within GinqAstWalker.groovy] Src=[private MethodCallExpression putMetaDataMethodCall(String key, Expression value) {]',
    '    Violation: Rule=SomeOtherRule P=2 Line=1495 Msg=[The method ignored is not used within GinqAstWalker.groovy] Src=[private boolean ignored() {]',
    '    Violation: Rule=UnusedPrivateMethod P=2 Line=1495 Msg=[The method isVisitingSelect is not used within GinqAstWalker.groovy] Src=[private boolean isVisitingSelect() {]',
    '    Violation: Rule=UnusedPrivateMethod P=2 Line=7 Msg=[a message that is not the unused-method shape] Src=[x]',
    '',
    '[CodeNarc (https://codenarc.org) v3.6.0]',
  ].join('\n');

  it('keeps the rule, the file from the File header, the line and the method name', () => {
    expect(parseCodeNarcFindings(report)).toEqual([
      {
        file: 'org/apache/groovy/ginq/provider/collection/GinqAstWalker.groovy',
        line: 1129,
        name: 'putMetaDataMethodCall',
      },
      {
        file: 'org/apache/groovy/ginq/provider/collection/GinqAstWalker.groovy',
        line: 1495,
        name: 'isVisitingSelect',
      },
    ]);
  });

  it('reports nothing for a clean report, a violation before any File header, or another rule', () => {
    expect(parseCodeNarcFindings('')).toEqual([]);
    expect(
      parseCodeNarcFindings(
        'Violation: Rule=UnusedPrivateMethod P=2 Line=3 Msg=[The method x is not used within X.groovy] Src=[x]',
      ),
    ).toEqual([]);
    expect(
      parseCodeNarcFindings(
        'File: A.groovy\n    Violation: Rule=UnusedPrivateField P=2 Line=3 Msg=[The method x is not used] Src=[x]',
      ),
    ).toEqual([]);
  });

  it('reads the version out of the report footer', () => {
    expect(codeNarcVersion(report)).toBe('3.6.0');
    expect(codeNarcVersion('no version here')).toBe('');
  });

  it('accepts exit 0 as CodeNarc running to completion and refuses a crash', () => {
    expect(() =>
      assertCompetitorRan('codenarc', 'CodeNarc completed\n<exit 0>', [0]),
    ).not.toThrow();
    expect(() =>
      assertCompetitorRan('codenarc', 'Exception in thread main\n<exit 1>', [0]),
    ).toThrow(/codenarc did not complete \(<exit 1>\)/);
  });
});
