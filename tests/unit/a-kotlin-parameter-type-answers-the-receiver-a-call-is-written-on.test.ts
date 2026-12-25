// **A Kotlin parameter's type answers the receiver a call is written on, in the file that holds nothing but the type.**
//
// The end-to-end case `a-kotlin-parameter-type-resolves-the-call` proves the join over a checkout. The rule the join
// rests on is a pair of facts the resolver reads - `parameterOwner` and `parameterType` on the parameter's own
// declaration - and a lookup that is asked for the receiver's type. This file holds the provider half and the resolver
// half to their own statements, so a regression is named at the level it happens rather than at a pipeline.
//
// **The decoys are the test.** A second class declares a `refresh` of its own, and it is merged first: a resolver
// reading the receiver by name alone lands on it. A parameter with no annotation must answer nothing rather than
// guessing a class from the same file.

import { describe, expect, it } from 'vitest';

import { KotlinProvider } from '../../packages/analyzer/src/languages/kotlin.js';
import {
  buildFileTypes,
  createClassIndex,
  mergeClassIndex,
  receiverTypeOf,
} from '../../packages/analyzer/src/resolution/receiver-types.js';
import { CAPTURE_TAGS } from '../../packages/shared/src/index.js';

import type {
  ReceiverLookup,
  TypedDeclaration,
} from '../../packages/analyzer/src/resolution/receiver-types.js';

function declaration(
  kind: TypedDeclaration['kind'],
  name: string,
  containerName: string | undefined,
  properties: Record<string, unknown>,
  nodeId: number,
): TypedDeclaration {
  return { kind, name, containerName, properties, nodeId };
}

const SERVICE_KT = [
  'class Unrelated {',
  '  fun refresh() {}',
  '}',
  '',
  'class RetryPolicy {',
  '  fun refresh() {}',
  '}',
  '',
  'class Service {',
  '  fun send(p: RetryPolicy) {',
  '    p.refresh()',
  '  }',
  '}',
  '',
].join('\n');

describe('the Kotlin provider files a parameter as a typed declaration', () => {
  it('writes parameterOwner and parameterType on the parameter capture', () => {
    const captures = new KotlinProvider().parse(SERVICE_KT, 'Service.kt');
    const parameter = captures.find(
      (capture) => capture.tag === CAPTURE_TAGS.VARIABLE_DEF && capture.name === 'p',
    );
    expect(parameter?.properties?.['parameterOwner']).toBe('Service.send');
    expect(parameter?.properties?.['parameterType']).toBe('RetryPolicy');
  });

  it('records the refresh on the parameter as a call and the type as a reference', () => {
    const captures = new KotlinProvider().parse(SERVICE_KT, 'Service.kt');
    const types = captures
      .filter((capture) => capture.tag === CAPTURE_TAGS.TYPE_REFERENCE)
      .map((capture) => capture.name);
    expect(types).toContain('RetryPolicy');
    const calls = captures
      .filter((capture) => capture.tag === CAPTURE_TAGS.METHOD_CALL)
      .map((capture) => capture.name);
    expect(calls).toContain('refresh');
  });
});

describe('the resolver answers the receiver from the parameter type, across files', () => {
  const index = createClassIndex();
  // **Merged first, and named first in the checkout**: the decoy is what a name-only reading reaches.
  mergeClassIndex(
    index,
    buildFileTypes([
      declaration('Class', 'Unrelated', undefined, {}, 1),
      declaration('Method', 'refresh', 'Unrelated', {}, 2),
    ]),
    '/Unrelated.kt',
  );
  mergeClassIndex(
    index,
    buildFileTypes([
      declaration('Class', 'RetryPolicy', undefined, {}, 3),
      declaration('Method', 'refresh', 'RetryPolicy', {}, 4),
    ]),
    '/RetryPolicy.kt',
  );
  mergeClassIndex(
    index,
    buildFileTypes([
      declaration('Class', 'Service', undefined, {}, 5),
      declaration('Method', 'send', 'Service', {}, 6),
      declaration(
        'Variable',
        'p',
        undefined,
        { parameterOwner: 'Service.send', parameterType: 'RetryPolicy' },
        7,
      ),
      declaration('Variable', 'raw', undefined, { parameterOwner: 'Service.send' }, 8),
    ]),
    '/Service.kt',
  );

  const at = (receiverOwners: readonly string[]): ReceiverLookup => ({
    index,
    origin: { file: '/Service.kt' },
    owners: receiverOwners,
  });

  it('answers the parameter with the class its annotation names, not the decoy', () => {
    expect(receiverTypeOf(at(['Service.send']), 'p')).toEqual({
      className: 'RetryPolicy',
      via: 'parameter',
    });
  });

  it('answers nothing for an unannotated parameter and for an unknown name', () => {
    expect(receiverTypeOf(at(['Service.send']), 'raw')).toBeUndefined();
    expect(receiverTypeOf(at(['Service.send']), 'q')).toBeUndefined();
  });

  it('refuses the parameter of another function, so the owner is a fact and not a label', () => {
    expect(receiverTypeOf(at(['Other.fn']), 'p')).toBeUndefined();
    expect(receiverTypeOf(at([]), 'p')).toBeUndefined();
  });
});
