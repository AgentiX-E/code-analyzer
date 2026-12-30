// **SwiftLint's JSON report gives a location, not a name, and the column is the declaration's name token.**
//
// `swiftlint analyze --reporter json` prints `{file, line, character, rule_id, reason}` for every violation, and the
// unused-declaration rule points `character` at the first byte of the declared name — `bootstrapInternal` in
// `    internal static func bootstrapInternal(…)`, `==` in `    static func == (lhs: …)`. These cases pin the rule
// filter, the bracket scan that tolerates warnings around the array on an exit-2 run, the name extraction for
// identifiers and operators, and the version banner.

import { describe, expect, it } from 'vitest';

import {
  assertCompetitorRan,
  parseSwiftLintFindings,
  swiftBuildLog,
  swiftLintDeclarationName,
  swiftLintVersion,
} from '../../../scripts/lib/deadcode-competitor.mjs';

describe('a Swift finding is read from SwiftLint JSON at its column', () => {
  const report = JSON.stringify([
    {
      character: 26,
      file: '/checkout/Sources/Logging/Logging.swift',
      line: 681,
      reason: 'Declarations should be referenced at least once within all files linted',
      rule_id: 'unused_declaration',
      severity: 'Error',
      type: 'Unused Declaration',
    },
    {
      character: 19,
      file: '/checkout/Sources/Logging/Locks.swift',
      line: 142,
      reason: 'Declarations should be referenced at least once within all files linted',
      rule_id: 'unused_declaration',
      severity: 'Error',
      type: 'Unused Declaration',
    },
    {
      character: 12,
      file: '/checkout/Sources/Logging/Locks.swift',
      line: 1,
      reason: 'Some other rule',
      rule_id: 'line_length',
      severity: 'Warning',
      type: 'Line Length',
    },
    { character: 1, file: '/checkout/A.swift', line: 2, rule_id: 'unused_declaration' },
    { file: '/checkout/A.swift', line: 3, character: 4, rule_id: 'unused_declaration' },
  ]);

  it('keeps the rule, the file, the line and the column', () => {
    expect(parseSwiftLintFindings(report)).toEqual([
      { file: '/checkout/Sources/Logging/Logging.swift', line: 681, character: 26 },
      { file: '/checkout/Sources/Logging/Locks.swift', line: 142, character: 19 },
      { file: '/checkout/A.swift', line: 2, character: 1 },
      { file: '/checkout/A.swift', line: 3, character: 4 },
    ]);
  });

  it('finds the array when a warning follows it on an exit-2 run', () => {
    const raw = `${report}\nwarning: [SwiftLint] a warning with brackets\n<exit 2>`;
    expect(parseSwiftLintFindings(raw)).toHaveLength(4);
  });

  it('reports nothing for a clean report or output that is not a JSON array', () => {
    expect(parseSwiftLintFindings('[]')).toEqual([]);
    expect(parseSwiftLintFindings('no json here')).toEqual([]);
    expect(parseSwiftLintFindings('[not json]')).toEqual([]);
    expect(parseSwiftLintFindings('{"rule_id":"unused_declaration"}')).toEqual([]);
  });

  it('reads an identifier or an operator from the column SwiftLint points at', () => {
    expect(
      swiftLintDeclarationName(
        '    internal static func bootstrapInternal(_ factory: (String) -> Any) {',
        26,
      ),
    ).toBe('bootstrapInternal');
    expect(
      swiftLintDeclarationName('    static func == (lhs: UInt8, rhs: IDENTIFIERS) -> Bool {', 17),
    ).toBe('==');
    expect(swiftLintDeclarationName('  private var lastBlockRemainder = 0', 15)).toBe(
      'lastBlockRemainder',
    );
    expect(swiftLintDeclarationName('', 1)).toBeUndefined();
    expect(swiftLintDeclarationName('    func (', 11)).toBeUndefined();
  });

  it('reads the version out of the `swiftlint version` banner', () => {
    expect(swiftLintVersion('0.65.1\n')).toBe('0.65.1');
    expect(swiftLintVersion('\u001b[32m0.65.1\u001b[0m')).toBe('0.65.1');
    expect(swiftLintVersion('no version here')).toBe('');
  });

  it('accepts exit 2 as SwiftLint reporting findings and refuses a crash', () => {
    expect(() => assertCompetitorRan('swiftlint', `${report}\n<exit 2>`, [2])).not.toThrow();
    expect(() =>
      assertCompetitorRan('swiftlint', 'Loading libsourcekitdInProc.so failed\n<exit 1>', [2]),
    ).toThrow(/swiftlint did not complete \(<exit 1>\)/);
  });

  it('selects one compiler log per Swift repository and falls back when none is keyed', () => {
    // **A shared log indexes the wrong module.** Each checkout's keyed variable wins over the unkeyed one, and a
    // repository whose own key is absent must not borrow another repository's log.
    const env = {
      SWIFT_BUILD_LOG_KRZYZANOWSKIM_CRYPTOSWIFT: '/logs/cryptoswift.log',
      SWIFT_BUILD_LOG: '/logs/single.log',
    };
    expect(swiftBuildLog('krzyzanowskim/CryptoSwift', env, '/repo/build.log')).toBe(
      '/logs/cryptoswift.log',
    );
    expect(swiftBuildLog('apple/swift-log', env, '/repo/build.log')).toBe('/logs/single.log');
    expect(swiftBuildLog('apple/swift-log', {}, '/repo/build.log')).toBe('/repo/build.log');
    expect(swiftBuildLog('my-org/my.repo', { SWIFT_BUILD_LOG_MY_ORG_MY_REPO: '/logs/x.log' })).toBe(
      '/logs/x.log',
    );
  });
});
