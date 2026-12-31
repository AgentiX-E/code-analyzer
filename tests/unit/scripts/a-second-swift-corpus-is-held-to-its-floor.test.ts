// **The second Swift corpus is held to its own floor, not folded into the first.**
//
// `krzyzanowskim/CryptoSwift@1.8.4` joined the measurement in R-367 and was tightened to 19 findings in R-368 against
// SwiftLint 0.65.1's 29, and the gate's rules apply to it exactly as they do to `apple/swift-log`: the ceiling is the
// measured figure (a tool that reports more did not find more), SwiftLint must have run at all
// (`competitorMinimum: 29`), the one decidable dead private function must still be found (recall floor 1), and the
// competitor's 16 extra claims must be explained by a rule rather than dismissed. The committed record is checked here
// too, so a hand edit to `benchmarks/dead-code.json` cannot leave a corpus the gate never sees.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const gate = require('../../../scripts/dead-code-gate.js') as {
  check: (artifact: unknown) => string[];
  FLOORS: Record<string, { findings: number; recall: number | null; competitorMinimum?: number }>;
};

const REPO = 'krzyzanowskim/CryptoSwift';

function cryptoSwiftRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    repo: REPO,
    language: 'swift',
    callEdges: 2414,
    considered: 1095,
    competitor: 'swiftlint',
    competitorTotal: 29,
    oursDead: 19,
    decidable: { oracleDead: 1, ours: { recall: 1 } },
    comparison: { competitorOnly: 16 },
    rows: {
      agree: [
        { file: 'Sources/CryptoSwift/BatchedCollection.swift', name: 'BatchedCollectionType' },
        { file: 'Sources/CryptoSwift/Blowfish.swift', name: 'reset' },
        { file: 'Sources/CryptoSwift/Foundation/Utils+Foundation.swift', name: 'perf' },
        { file: 'Sources/CryptoSwift/PKCS/PKCS7Padding.swift', name: 'Error' },
      ],
      oursOnly: [
        {
          file: 'Sources/CryptoSwift/CS_BigInt/BigUInt.swift',
          name: 'extract',
          oracleSays: 'not-in-universe',
        },
        {
          file: 'Sources/CryptoSwift/CS_BigInt/Subtraction.swift',
          name: 'subtractWordReportingOverflow',
          oracleSays: 'not-in-universe',
        },
        {
          file: 'Sources/CryptoSwift/CS_BigInt/Subtraction.swift',
          name: 'subtractWord',
          oracleSays: 'not-in-universe',
        },
        {
          file: 'Sources/CryptoSwift/UInt16+Extension.swift',
          name: 'init',
          oracleSays: 'not-in-universe',
        },
      ],
      competitorOnly: Array.from({ length: 16 }, (_, index) => ({
        file: `Sources/CryptoSwift/F${String(index)}.swift`,
        name: `claim${String(index)}`,
        ourVerdict:
          index < 14
            ? 'live: the product considered this declaration and reaches it'
            : 'not considered live by either surface',
      })),
    },
    ...overrides,
  };
}

function cryptoSwiftMessages(overrides: Record<string, unknown> = {}): string[] {
  return gate
    .check({ rows: [cryptoSwiftRow(overrides)] })
    .filter((message) => message.includes(REPO));
}

describe('the second Swift corpus is held to its own floor', () => {
  it('accepts the recorded figure and holds a fourth corpus to the same rules', () => {
    expect(gate.FLOORS[REPO]).toMatchObject({
      findings: 19,
      recall: 1,
      competitorMinimum: 29,
    });
    expect(cryptoSwiftMessages()).toEqual([]);
  });

  it('rejects a twentieth finding above the measured ceiling', () => {
    expect(
      cryptoSwiftMessages({ oursDead: 20 }).some((message) =>
        /20 findings, ceiling 19/.test(message),
      ),
    ).toBe(true);
  });

  it('rejects a SwiftLint run that reported fewer than the observed 29 findings', () => {
    expect(
      cryptoSwiftMessages({ competitorTotal: 28 }).some((message) => /did not run/.test(message)),
    ).toBe(true);
  });

  it('rejects a miss on the oracle’s one decidable dead function', () => {
    expect(
      cryptoSwiftMessages({ decidable: { oracleDead: 1, ours: { recall: 0 } } }).some((message) =>
        /recall 0 against 1 oracle-dead symbols/.test(message),
      ),
    ).toBe(true);
  });

  it('rejects a row whose competitor findings are mostly unexplained', () => {
    const explainedNone = cryptoSwiftMessages({
      comparison: { competitorOnly: 10 },
      rows: {
        agree: [],
        oursOnly: [],
        competitorOnly: [
          { file: 'A.swift', name: 'a', ourVerdict: 'not considered live by either surface' },
        ],
      },
    });
    expect(explainedNone.some((message) => /only 0 of 10 competitor findings/.test(message))).toBe(
      true,
    );
  });

  it('finds the committed record passing with fourteen corpora and seven languages', () => {
    const artifact = JSON.parse(
      readFileSync(new URL('../../../benchmarks/dead-code.json', import.meta.url), 'utf8'),
    ) as { rows: { repo: string }[]; languages: string[] };
    expect(artifact.rows).toHaveLength(14);
    expect(artifact.languages).toHaveLength(7);
    expect(artifact.rows.some((row) => row.repo === REPO)).toBe(true);
    expect(gate.check(artifact)).toEqual([]);
  });
});
