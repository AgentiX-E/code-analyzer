// @code-analyzer/analyzer — an explicit `as` assertion states a local's type.
//
// **The call graph lost a scored family of edges at an `as` cast.** In `redis/ioredis@5.4.2`,
// `Pipeline.fillResult` writes `const cluster = this.redis as Cluster` and then calls
// `cluster.handleError(...)` and `cluster.refreshSlotsCache()`. The independent TS-checker oracle scores both as
// internal calls to `Cluster` methods in `cluster/index.ts`. The provider recorded no local type for a name bound to
// an `as_expression`, so the receiver walk stopped at `cluster` before it could reach either method.
//
// The fix reads the asserted type the developer wrote. An `as` assertion is a type the source states as explicitly as
// a `:` annotation — unlike a call's inferred return, it needs no guess — so it belongs in the same `localTypes` map
// the reader already consults. Only a plain `as <identifier>` assertion on a local is read: an `as const`, a generic
// (`as Array<T>`), a computed type and a cast to a literal are refused rather than reduced to a name nobody declares.
//
// These cases drive the real `TypeScriptProvider.parse` and assert the `localTypes` fact it emits, the same instrument
// R-194 used to prove the `this.method()` binding.

import { CAPTURE_TAGS } from '@code-analyzer/shared';
import { describe, it, expect } from 'vitest';

import { TypeScriptProvider } from '../languages/typescript.js';

const provider = new TypeScriptProvider();

function localTypesOf(source: string): Record<string, string> {
  const captures = provider.parse(source, 'test.ts');
  const method = captures.find(
    (c) =>
      (c.tag === CAPTURE_TAGS.METHOD_DEF || c.tag === CAPTURE_TAGS.FUNCTION_DEF) &&
      c.name === 'fill',
  );
  const raw = method?.properties?.['localTypes'];
  if (typeof raw !== 'string') return {};
  const parsed: unknown = JSON.parse(raw);
  return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, string>) : {};
}

describe('TypeScriptProvider — explicit as-assertion local type', () => {
  it('records a plain `as ClassName` assertion as the local type', () => {
    const locals = localTypesOf(
      'class P { fill(){ const cluster = this.redis as Cluster; cluster.handleError(); } }',
    );
    expect(locals).toMatchObject({ cluster: 'Cluster' });
  });

  it('records an `as` assertion on an arbitrary expression, not only on `this.field`', () => {
    const locals = localTypesOf(
      'function fill(){ const node = getNode() as Cluster; node.handleError(); }',
    );
    expect(locals).toMatchObject({ node: 'Cluster' });
  });

  it('refuses `as const` — a literal is not a class a method can be found in', () => {
    const locals = localTypesOf('function fill(){ const key = name as const; }');
    expect(locals).not.toHaveProperty('key');
  });

  it('refuses a generic assertion (`as Array<T>`) — no class named `Array` declares these methods', () => {
    const locals = localTypesOf('function fill(){ const items = raw as Array<string>; }');
    expect(locals).not.toHaveProperty('items');
  });

  it('does not override an explicit `:` annotation with a later `as`', () => {
    const locals = localTypesOf('function fill(){ const value: Redis = raw as Cluster; }');
    expect(locals).toMatchObject({ value: 'Redis' });
  });

  it('keeps the R-194 `this.method()` binding intact beside an `as` cast', () => {
    const locals = localTypesOf(
      'class P { fill(){ const item = this.shiftCommand() as CommandItem; } }',
    );
    // The `as` assertion is the explicit type; the `this.method()` binding stays available for the bare form.
    expect(locals).toMatchObject({ item: 'CommandItem' });
  });
});
