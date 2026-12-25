// **A name written only in a type position is a dependency, and the three languages state it the same way.**
//
// Rows #12 and #14 of the capability register are end-to-end cases: a checkout in three languages is indexed and the
// report is read. The provider half is the rule the end-to-end case depends on, and it has never been asserted at the
// level a parser can be held to - *this capture, on this line, for this name, with the tag `type.reference` and no
// call*. Without that unit reading a provider that dropped the capture could be replaced by one that guessed from the
// whole file and the end-to-end test would still pass on the fixtures it uses.
//
// **Two decoys in each fixture.** A typed class that is named only in a type position must be captured; a class the
// fixture declares and never types anywhere must not be; and the typed name must not also be filed as a call, which is
// the other half of "a dependency, not a call".

import { describe, expect, it } from 'vitest';

import { JavaProvider } from '../../packages/analyzer/src/languages/java.js';
import { KotlinProvider } from '../../packages/analyzer/src/languages/kotlin.js';
import { PythonProvider } from '../../packages/analyzer/src/languages/python.js';
import { CAPTURE_TAGS } from '../../packages/shared/src/index.js';

interface Provider {
  parse(
    source: string,
    filePath: string,
  ): ReadonlyArray<{
    tag: string;
    name?: string;
    startLine: number;
  }>;
}

const typeReferences = (provider: Provider, source: string, filePath: string) =>
  provider.parse(source, filePath).filter((capture) => capture.tag === CAPTURE_TAGS.TYPE_REFERENCE);

const callNames = (provider: Provider, source: string, filePath: string) =>
  provider
    .parse(source, filePath)
    .filter(
      (capture) =>
        capture.tag === CAPTURE_TAGS.FUNCTION_CALL || capture.tag === CAPTURE_TAGS.METHOD_CALL,
    )
    .map((capture) => capture.name);

describe('Java names a dependency written only as a field or parameter type', () => {
  const SOURCE = [
    'class Registry {',
    '  void refresh() { }',
    '}',
    '',
    'class RetryPolicy {',
    '  boolean allow() { return true; }',
    '}',
    '',
    'class Orphan {',
    '  void nobody() { }',
    '}',
    '',
    'class Service {',
    '  private final Registry registry;',
    '  void use(RetryPolicy policy) { }',
    '}',
    '',
  ].join('\n');

  it('captures the field type and the parameter type, on the lines they are written', () => {
    const references = typeReferences(new JavaProvider(), SOURCE, 'Service.java');
    expect(references.map((capture) => capture.name)).toEqual(
      expect.arrayContaining(['Registry', 'RetryPolicy']),
    );
    expect(references.find((capture) => capture.name === 'Registry')?.startLine).toBe(14);
    expect(references.find((capture) => capture.name === 'RetryPolicy')?.startLine).toBe(15);
  });

  it('leaves a class named nowhere and a type position that is not a call', () => {
    const provider = new JavaProvider();
    const names = typeReferences(provider, SOURCE, 'Service.java').map((capture) => capture.name);
    expect(names).not.toContain('Orphan');
    expect(callNames(provider, SOURCE, 'Service.java')).not.toEqual(
      expect.arrayContaining(['Registry', 'RetryPolicy']),
    );
  });
});

describe('Python names a dependency written only in an annotation', () => {
  const SOURCE = [
    'class RetryPolicy:',
    '    def allow(self) -> bool:',
    '        return True',
    '',
    'class Orphan:',
    '    def nobody(self) -> None:',
    '        pass',
    '',
    'class Service:',
    '    def send(self, policy: RetryPolicy) -> RetryPolicy:',
    '        return policy',
    '',
  ].join('\n');

  it('captures the annotated parameter and return type, and nothing for the orphan', () => {
    const references = typeReferences(new PythonProvider(), SOURCE, 'service.py');
    expect(references.map((capture) => capture.name)).toEqual(
      expect.arrayContaining(['RetryPolicy']),
    );
    expect(references.map((capture) => capture.name)).not.toContain('Orphan');
    expect(
      references.every((capture) => capture.name !== 'RetryPolicy' || capture.startLine === 10),
    ).toBe(true);
  });

  it('does not file the type mention as a call', () => {
    const provider = new PythonProvider();
    const calls = callNames(provider, SOURCE, 'service.py');
    expect(calls).not.toContain('RetryPolicy');
  });
});

describe('Kotlin names a dependency written only in a parameter type', () => {
  const SOURCE = [
    'class RetryPolicy {',
    '  fun allow(): Boolean = true',
    '}',
    '',
    'class Orphan {',
    '  fun nobody() {}',
    '}',
    '',
    'class Service {',
    '  fun send(policy: RetryPolicy, limit: Int): Boolean = policy.allow()',
    '}',
    '',
  ].join('\n');

  it('captures the parameter type on its own line', () => {
    const references = typeReferences(new KotlinProvider(), SOURCE, 'Service.kt');
    const names = references.map((capture) => capture.name);
    expect(names).toEqual(expect.arrayContaining(['RetryPolicy']));
    expect(names).not.toContain('Orphan');
    expect(references.find((capture) => capture.name === 'RetryPolicy')?.startLine).toBe(10);
  });

  it('keeps the type mention out of the call captures', () => {
    const provider = new KotlinProvider();
    const calls = callNames(provider, SOURCE, 'Service.kt');
    expect(calls).toContain('allow');
    expect(calls).not.toContain('RetryPolicy');
  });
});
