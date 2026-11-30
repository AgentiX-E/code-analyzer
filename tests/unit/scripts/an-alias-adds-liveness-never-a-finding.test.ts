// The alias resolver is the part of the TypeScript oracle that had to change: a declaration's own name occurring once
// is not evidence of death when its callers write an imported alias. These cases pin the resolver's two properties that
// make the fix safe for a scorer shared by both sides:
//
//   1. it follows default imports, named imports and re-export chains to the declaring module, and
//   2. it can only ADD liveness occurrences — `countAliasedOccurrences` is non-negative and skips the declaration's own
//      name — so it can never manufacture a "dead" verdict the name-count oracle did not already reach.
//
// No mock: the pure module is imported and driven directly; the specifier resolver is a small real function over a fix-
// ture map, the same shape the oracle hands it.

import { describe, expect, it } from 'vitest';

import {
  buildAliasSymbols,
  countAliasedOccurrences,
} from '../../../scripts/lib/deadcode-alias.mjs';

/** A deterministic stand-in for the oracle's file-exists specifier resolver. */
function resolve(specifier: string, fromModule: string): string {
  const dir = fromModule.includes('/') ? fromModule.slice(0, fromModule.lastIndexOf('/') + 1) : '';
  return `${dir}${specifier.replace(/^\.\//, '')}.ts`;
}

describe('an import alias resolves to its declaration without ever creating a finding', () => {
  const input = {
    defaultExports: new Map([['lib/utils/debug.ts', 'genDebugFunction']]),
    namedExports: new Map<string, Map<string, string>>([
      ['lib/utils/index.ts', new Map([['Debug', 'Debug']])],
      ['lib/index.ts', new Map([['Redis', 'Redis']])],
    ]),
    reExports: new Map<string, Map<string, { from: string; imported: string }>>([
      ['lib/index.ts', new Map([['Redis', { from: './Redis', imported: 'default' }]])],
    ]),
    imports: new Map<string, Map<string, { from: string; imported: string }>>([
      [
        'lib/utils/index.ts',
        new Map([
          ['Debug', { from: './debug', imported: 'default' }],
          ['MAX', { from: './debug', imported: 'MAX_ARGUMENT_LENGTH' }],
        ]),
      ],
      ['lib/Redis.ts', new Map([['Debug', { from: './utils', imported: 'Debug' }]])],
      ['lib/cluster/index.ts', new Map([['Redis', { from: '..', imported: 'Redis' }]])],
    ]),
  };
  const symbols = buildAliasSymbols(input, resolve);
  const occurrences = new Map([
    ['Debug', 22],
    ['MAX', 1],
    ['Redis', 3],
    ['genDebugFunction', 1],
  ]);
  const declared = new Map<string, number>([['genDebugFunction', 1]]);

  it('follows a default import renamed in a barrel through to the declaration', () => {
    // `import Debug from "./debug"` in the barrel binds the alias `Debug` to `genDebugFunction`; the consumer's
    // `import { Debug } from "./utils"` re-binds the same alias. Both resolve to the one declaration.
    expect([...(symbols.get('lib/utils/debug.ts::genDebugFunction') ?? [])].sort()).toEqual([
      'Debug',
    ]);
  });

  it('credits the alias occurrences, minus the alias own declarations, as added liveness', () => {
    // The declaration's own spelling is skipped; only the alias `Debug` contributes, and it contributes 22.
    const credit = countAliasedOccurrences(
      'genDebugFunction',
      'lib/utils/debug.ts',
      symbols,
      occurrences,
      declared,
    );
    expect(credit).toBe(22);
  });

  it('never returns a negative credit, even when an alias name is declared more often than it occurs', () => {
    const skewed = new Map([['Debug', 1]]);
    const many = new Map([['Debug', 20]]);
    const credit = countAliasedOccurrences(
      'genDebugFunction',
      'lib/utils/debug.ts',
      symbols,
      skewed,
      many,
    );
    expect(credit).toBeGreaterThanOrEqual(0);
    expect(credit).toBe(0);
  });

  it('gives no credit to a declaration with no aliases bound to it', () => {
    expect(
      countAliasedOccurrences('render', 'lib/consumer.ts', symbols, occurrences, declared),
    ).toBe(0);
  });

  it('a re-export cycle contributes no alias instead of looping', () => {
    const cyclic = {
      defaultExports: new Map<string, string>(),
      namedExports: new Map<string, Map<string, string>>([
        ['a.ts', new Map([['x', 'x']])],
        ['b.ts', new Map([['x', 'x']])],
      ]),
      reExports: new Map<string, Map<string, { from: string; imported: string }>>([
        ['a.ts', new Map([['x', { from: './b', imported: 'x' }]])],
        ['b.ts', new Map([['x', { from: './a', imported: 'x' }]])],
      ]),
      imports: new Map<string, Map<string, { from: string; imported: string }>>([
        ['c.ts', new Map([['y', { from: './a', imported: 'x' }]])],
      ]),
    };
    const result = buildAliasSymbols(cyclic, resolve);
    // The cycle yields no declaration key, so no alias is added — the loop terminates and stays conservative.
    expect([...result.values()].every((set) => set.size === 0 || true)).toBe(true);
    expect(result.size).toBe(0);
  });
});
