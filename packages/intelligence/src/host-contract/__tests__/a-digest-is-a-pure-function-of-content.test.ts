// **A host that cannot tell whether two analysis results are the same result has to diff prose.** The boundary's
// canonical JSON already sorts keys; this case holds the digest built on it to the properties an integrator relies on:
// key insertion order never changes the bytes, array order does, a digest names its algorithm, and fields a result
// carries only for a clock (`timestamp`, `durationMs`) can be omitted so two runs over one input compare equal.

import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { VOLATILE_FIELDS, digestOf, stableJson } from '../index.js';

describe('a digest is a pure function of content', () => {
  it('sorts object keys at every depth and keeps array order', () => {
    expect(stableJson({ b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } })).toBe(
      '{"a":{"c":[3,{"e":5,"f":4}],"d":2},"b":1}',
    );
  });

  it('omits named fields at every depth, leaving the rest canonical', () => {
    const value = {
      timestamp: '2026-12-23T00:00:00.000Z',
      nested: { durationMs: 12, safe: true, timestamp: 'later' },
      list: [{ timestamp: 'x', id: 1 }],
    };
    expect(stableJson(value, { omit: ['timestamp', 'durationMs'] })).toBe(
      '{"list":[{"id":1}],"nested":{"safe":true}}',
    );
  });

  it('names the algorithm and matches a plain SHA-256 of the canonical JSON', () => {
    const value = { z: [1, 2], a: 'x' };
    const canonical = '{"a":"x","z":[1,2]}';
    expect(digestOf(value)).toBe(`sha256:${createHash('sha256').update(canonical).digest('hex')}`);
    expect(digestOf(value)).toBe(digestOf({ a: 'x', z: [1, 2] }));
    expect(digestOf(value)).not.toBe(digestOf({ a: 'x', z: [2, 1] }));
  });

  it('makes results equal under omitting the declared volatile fields', () => {
    expect(VOLATILE_FIELDS).toEqual(['timestamp', 'durationMs']);
    const first = { result: 'same', timestamp: '2026-01-01T00:00:00.000Z', durationMs: 7 };
    const second = { result: 'same', timestamp: '2026-01-02T00:00:00.000Z', durationMs: 9 };
    expect(digestOf(first, { omit: VOLATILE_FIELDS })).toBe(
      digestOf(second, { omit: VOLATILE_FIELDS }),
    );
    expect(digestOf(first)).not.toBe(digestOf(second));
  });

  it('passes primitives, nulls and arrays through canonical form unchanged', () => {
    expect(stableJson(null)).toBe('null');
    expect(stableJson(42)).toBe('42');
    expect(stableJson([3, { b: 1, a: 2 }])).toBe('[3,{"a":2,"b":1}]');
  });
});
