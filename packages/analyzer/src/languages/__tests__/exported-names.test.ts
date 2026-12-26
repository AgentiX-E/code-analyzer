// One walk instead of sixty-six, and the two must agree.
//
// **The method exists to replace a quadratic, so the only interesting question is whether it answers the same.** A
// faster wrong answer is worse than a slow right one, and **this file is a differential test rather than a fixture**:
// it takes real files, collects the set in one walk, and **compares it against the per-symbol predicate the phase
// used to call** - so **a disagreement anywhere shows up as a failing case rather than as a changed index.**

import { readFileSync, existsSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { getOrLoadProvider } from '../../pipeline/phase-helpers.js';

/** Real files, checked in, so the test does not depend on a checkout. */
const FILES = [
  'packages/shared/src/types/capture-tags.ts',
  'packages/shared/src/constants/edge-types.ts',
  'packages/shared/src/index.ts',
];

describe('exportedNames agrees with the predicate it replaces', () => {
  it('collects the same names the per-symbol check would have confirmed', async () => {
    const provider = await getOrLoadProvider('typescript');
    expect(provider).not.toBeNull();
    if (!provider) return;

    let compared = 0;
    for (const file of FILES) {
      if (!existsSync(file)) continue;
      const source = readFileSync(file, 'utf8');

      // **The set, in one walk.**
      // **Optional on the interface**, so the case skips rather than casting: a provider without it is one the
      // phase falls back for, which is a supported state rather than a test failure.
      if (!provider.exportedNames) continue;
      const collected = provider.exportedNames(source);
      if (collected === null) throw new Error(`typescript collected no exports for ${file}`);

      // **The answer the old path produced**, by parsing the file and asking about every capture name it emitted.
      const captures = provider.parse(source, file);
      const named = captures.map((c) => c.name).filter((n): n is string => typeof n === 'string');
      const perSymbol = new Set(named.filter((n) => provider.isExported(source, n)));

      // **Every name the predicate confirms is in the set.** The other direction is not asserted, and the reason is
      // the point of collecting rather than verifying: **a set may hold a name no capture happened to mention** -
      // that is what makes it a set of the file's exports rather than of the captures' questions.
      for (const name of perSymbol) {
        expect(collected.has(name)).toBe(true);
        compared += 1;
      }
    }

    // **And the differential ran on something**, so a test that compared zero names fails instead of passing.
    expect(compared).toBeGreaterThan(0);
  }, 600_000);

  it('says nothing about a file with no exports', async () => {
    const provider = await getOrLoadProvider('typescript');
    if (!provider) return;

    // **A collection must not manufacture exports**, and the cheapest way to check is a file with none.
    if (!provider.exportedNames) return;
    const names = provider.exportedNames('const x = 1;\nfunction f() { return x; }\n');
    expect(names?.size).toBe(0);
  }, 600_000);

  it('collects the same public names for Java that its per-symbol predicate confirms', async () => {
    // **Java's export is a modifier, not an `export_statement`.** The base collector read only the latter and
    // returned an empty set, which the phase took as `exported=false` on every Java node — so a published library had
    // no published surface. This provider answers from the tree in one walk, and the differential checks it against
    // the predicate declaration by declaration.
    const provider = await getOrLoadProvider('java');
    expect(provider).not.toBeNull();
    if (!provider || !provider.exportedNames) return;

    const source = [
      'package demo;',
      'public class Outer extends Base {',
      '  public String name;',
      '  public int first, second;',
      '  private int hidden;',
      '  protected void kept() {}',
      '  @Override public String toString() { return name; }',
      '  public static class Inner { public void run() {} }',
      '  class PackagePrivate { public void oops() {} }',
      '  private void secret() {}',
      '}',
      'interface Contract { void implicit(); }',
      'public interface Api { void declared(); public void explicit(); }',
      'public enum Mode { ON, OFF; public boolean on() { return true; } }',
    ].join('\n');

    const collected = provider.exportedNames(source);
    expect(collected).not.toBeNull();
    if (collected === null) return;
    const captures = provider.parse(source, 'Outer.java');
    const named = [
      ...new Set(captures.map((c) => c.name).filter((n): n is string => typeof n === 'string')),
    ];
    for (const name of named) {
      expect(collected.has(name), `${name} collected`).toBe(provider.isExported(source, name));
    }
    expect(collected.has('Outer')).toBe(true);
    expect(collected.has('Inner')).toBe(true);
    expect(collected.has('toString')).toBe(true);
    expect(collected.has('first')).toBe(true);
    expect(collected.has('second')).toBe(true);
    expect(collected.has('name')).toBe(true);
    expect(collected.has('hidden')).toBe(false);
    expect(collected.has('secret')).toBe(false);
    expect(collected.has('kept')).toBe(false);
    expect(collected.has('Api')).toBe(true);
    expect(collected.has('explicit')).toBe(true);
    expect(collected.has('declared')).toBe(false);
  }, 600_000);

  it('collects the Kotlin public names and refuses the private, internal and protected ones', async () => {
    // **Kotlin's visibility is a keyword, not a statement.** `private fun secret` and `internal fun shared` are
    // not part of a library's surface, while a public member of a public class is. `exportedNames` walks the tree
    // for exactly that, and `null` now means the provider has no answer rather than "Kotlin is unsupported".
    const provider = await getOrLoadProvider('kotlin');
    expect(provider).not.toBeNull();
    if (!provider) return;
    const names = provider.exportedNames?.(
      [
        'package demo',
        'class Outer {',
        '  fun run() {}',
        '  private fun secret() {}',
        '  internal fun shared() {}',
        '  protected fun kept() {}',
        '}',
        'private fun top() {}',
        'fun visible() {}',
      ].join('\n'),
    );
    expect(names).not.toBeNull();
    expect(names?.has('Outer')).toBe(true);
    expect(names?.has('run')).toBe(true);
    expect(names?.has('visible')).toBe(true);
    expect(names?.has('secret')).toBe(false);
    expect(names?.has('shared')).toBe(false);
    expect(names?.has('kept')).toBe(false);
    expect(names?.has('top')).toBe(false);
  }, 600_000);
});
