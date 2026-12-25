// **A name in a type position is a dependency, and it is not a call.**
//
// `type.reference` was a reference kind with no producer for a long time: the mapping from the tag to the reference
// kind `type` existed and nothing ever emitted the tag. The end-to-end case `a-type-mention-is-a-dependency` covers the
// report over a checkout; this file holds the two unit statements it rests on - the provider files the mention under
// the type tag exactly once and on its own line, and the pipeline maps that tag to the reference kind `type` rather
// than the `call` the mapping's fall-through answers.

import { describe, expect, it } from 'vitest';

import { TypeScriptProvider } from '../../packages/analyzer/src/languages/typescript.js';
import { captureTagToReferenceKind } from '../../packages/analyzer/src/pipeline/phase-helpers.js';
import { CAPTURE_TAGS } from '../../packages/shared/src/index.js';

// **The zod shape, in five lines**: a private class named once inside `<T extends typeof Class>`, and a decoy that
// nothing names. `Unused` is the control: a provider that captured every class name as a type mention would pass the
// first assertion and be wrong.
const TYPES_TS = [
  'abstract class Class {',
  '  constructor(..._: unknown[]) {}',
  '}',
  'export const instanceOfType = <T extends typeof Class>(cls: T): boolean => cls !== null;',
  'class Unused { run(): void {} }',
].join('\n');

describe('the TypeScript provider files a type mention as a type reference', () => {
  const captures = new TypeScriptProvider().parse(TYPES_TS, 'types.ts');

  it('emits exactly one type reference for the named class, on its line', () => {
    const types = captures.filter((capture) => capture.tag === CAPTURE_TAGS.TYPE_REFERENCE);
    expect(types.map((capture) => capture.name)).toEqual(['Class']);
    expect(types[0]?.startLine).toBe(4);
  });

  it('leaves the decoy and the call captures alone', () => {
    expect(captures.filter((capture) => capture.tag === CAPTURE_TAGS.TYPE_REFERENCE)).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'Unused' })]),
    );
    const calls = captures.filter(
      (capture) =>
        capture.tag === CAPTURE_TAGS.FUNCTION_CALL || capture.tag === CAPTURE_TAGS.METHOD_CALL,
    );
    expect(calls.map((capture) => capture.name)).not.toContain('Class');
  });
});

describe('the pipeline reads the tag as a type and not a call', () => {
  it('maps type.reference to type, beside call tags that map to call', () => {
    expect(captureTagToReferenceKind(CAPTURE_TAGS.TYPE_REFERENCE)).toBe('type');
    expect(captureTagToReferenceKind(CAPTURE_TAGS.FUNCTION_CALL)).toBe('call');
    expect(captureTagToReferenceKind(CAPTURE_TAGS.METHOD_CALL)).toBe('call');
    expect(captureTagToReferenceKind(CAPTURE_TAGS.VARIABLE_ACCESS)).toBe('access');
  });
});
