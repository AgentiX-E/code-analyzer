import { SUPPORTED_LANGUAGES } from '@code-analyzer/shared';
import { describe, expect, it } from 'vitest';

import {
  assumptionsFromSource,
  AssumptionsRegister,
  BackendRegistry,
  buildCapabilityCards,
  capabilityCard,
  capabilityCoverage,
  CapabilityRegistry,
  CHECKED_LANGUAGES,
  FORMAT_LANGUAGES,
  makeObligation,
  obligationId,
  verifyWithRegistry,
  type BackendAdapter,
  type CapabilityCard,
} from '../index.js';

const backend = {
  id: 'test-backend',
  digest: 'd'.repeat(64),
  source: 'unit-test',
  kind: 'in-repo' as const,
};

function obligation(overrides: Partial<Parameters<typeof makeObligation>[0]> = {}) {
  return makeObligation({
    subject: { lang: 'typescript', file: 'a.ts', symbol: 'M', hostRegistered: true },
    fragment: 'ts-switch-state',
    property: { kind: 'invariant', spec: 'NoDoubleCharge' },
    sourceRef: { file: 'a.ts', line: 4, hash: 'abc' },
    semantics: { gaps: ['switch fragment only'] },
    ...overrides,
  });
}

describe('capability cards', () => {
  it('cover every scanner language exactly once with honest ceilings', () => {
    const registry = new CapabilityRegistry();
    const cards = registry.all();
    expect(cards.map((c) => c.lang)).toEqual([...SUPPORTED_LANGUAGES].sort());
    expect(capabilityCoverage()).toEqual({
      total: SUPPORTED_LANGUAGES.length,
      missing: [],
      falseProven: 0,
    });
    expect(
      cards
        .filter((c) => c.trust === 'checked')
        .map((c) => c.lang)
        .sort(),
    ).toEqual([...CHECKED_LANGUAGES].sort());
    const program = cards.filter((c) => c.isProgramLanguage);
    expect(program.every((c) => !FORMAT_LANGUAGES.includes(c.lang as never))).toBe(true);
    expect(registry.get('typescript').visualization).toBe(true);
    expect(registry.get('pdf').trust).toBe('not-applicable');
    expect(registry.get('pdf').visualization).toBe(false);
    for (const lang of FORMAT_LANGUAGES.filter((l) => l !== 'pdf')) {
      expect(registry.get(lang).trust).toBe('schema-checked');
    }
    const noBackend = cards.find((c) => c.lang === 'rust');
    expect(noBackend?.trust).toBe('trusted/no-backend');
    expect(buildCapabilityCards().length).toBe(SUPPORTED_LANGUAGES.length);
  });

  it('rejects proven unless both soundness flags are present', () => {
    const base = {
      lang: 'rust',
      isProgramLanguage: true,
      preconditions: ['x'],
      depth: 'contract',
      trust: 'proven' as const,
      backend: 'verus',
      backendKind: 'external-binary',
      visualization: true,
      visualizationKind: 'stateDiagram-v2',
      semanticsGaps: ['unsafe subset'],
    };
    expect(capabilityCard({ ...base, soundness: { frontend: true, backend: true } }).trust).toBe(
      'proven',
    );
    expect(() => capabilityCard(base)).toThrow(/without frontend and backend soundness/);
    expect(() =>
      capabilityCard({ ...base, soundness: { frontend: true, backend: false } }),
    ).toThrow();
    expect(() =>
      capabilityCard({ ...base, soundness: { frontend: false, backend: true } }),
    ).toThrow();
    expect(capabilityCard({ ...base, trust: 'checked', soundness: undefined }).trust).toBe(
      'checked',
    );
  });

  it('refuses duplicate, unknown and false-proven cards', () => {
    const card = buildCapabilityCards()[0]!;
    expect(() => new CapabilityRegistry([card, card])).toThrow(/duplicate capability card/);
    expect(() => new CapabilityRegistry([card]).get('nope')).toThrow(/no capability card/);
    const bad: CapabilityCard = { ...card, lang: 'ghost', trust: 'proven', soundness: undefined };
    const partial: CapabilityCard = {
      ...card,
      lang: 'half',
      trust: 'proven',
      soundness: { frontend: true, backend: false },
    };
    const good: CapabilityCard = {
      ...card,
      lang: 'solid',
      trust: 'proven',
      soundness: { frontend: true, backend: true },
    };
    const registry = new CapabilityRegistry([card, bad, partial, good]);
    expect(registry.falseProvenCount()).toBe(2);
    const coverage = capabilityCoverage(registry);
    expect(coverage.missing.length).toBeGreaterThan(0);
    expect(coverage.falseProven).toBe(2);
  });
});

describe('verification obligations', () => {
  it('derive deterministic ids and preserve the optional backend descriptor', () => {
    const first = obligation({ backend });
    const second = obligation();
    expect(first.id).toBe(second.id);
    expect(first.id).toMatch(/^[0-9a-f]{16}$/);
    expect(first.backend).toEqual(backend);
    expect(second.backend).toBeUndefined();
    expect(obligationId(first.subject, { kind: 'invariant', spec: 'Other' })).not.toBe(first.id);
  });

  it('refuses an obligation with no declared semantic gap', () => {
    expect(() => obligation({ semantics: { gaps: [] } })).toThrow(/semantics gaps/);
  });
});

describe('assumption register', () => {
  it('parses annotated and declared assumptions with anchors and marks', () => {
    const source = [
      '// TRUSTED: state enum is closed',
      'const x = 1;',
      '# TRUSTED: shell exit code is 0 on success',
      '/* TRUSTED: callback runs once */',
      '/** TRUSTED: doc-comment assumption */',
      '-- TRUSTED: db transaction is serializable',
      '// TRUSTED:',
      '// not an annotation',
      'const untouched = 2;',
    ].join('\n');
    const assumptions = assumptionsFromSource(source, 'flow.ts', [
      { text: 'caller holds the lock', line: 2, guaranteed: true },
      { text: 'clock is monotonic', line: 99 },
    ]);
    expect(assumptions).toHaveLength(7);
    expect(assumptions.map((a) => a.n)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(assumptions[0]).toMatchObject({
      file: 'flow.ts',
      line: 1,
      mark: '',
      unguaranteed: false,
    });
    expect(assumptions[3]).toMatchObject({ text: 'doc-comment assumption', line: 5, mark: '' });
    expect(assumptions[5]).toMatchObject({ text: 'caller holds the lock', line: 2, mark: '' });
    expect(assumptions[6]).toMatchObject({
      text: 'clock is monotonic',
      line: 99,
      anchorText: '',
      mark: '(!)',
      unguaranteed: true,
    });
  });

  it('numbers and renders a mutable register', () => {
    const register = new AssumptionsRegister();
    const first = register.add({
      text: 'trusted input',
      file: 'a.ts',
      line: 3,
      anchorText: 'const x',
      unguaranteed: false,
      mark: '',
    });
    register.add({
      text: 'unchecked input',
      file: 'a.ts',
      line: 7,
      anchorText: 'const y',
      unguaranteed: true,
      mark: '(!)',
    });
    expect(first.n).toBe(1);
    expect(register.all()).toHaveLength(2);
    expect(register.render()).toContain('A1 a.ts:3 trusted input');
    expect(register.render()).toContain('A2 a.ts:7 unchecked input (!)');
  });
});

describe('backend registry', () => {
  const adapter: BackendAdapter = {
    id: 'adapter-1',
    digest: backend.digest,
    verify: () => ({ kind: 'holds', evidence: { ok: true } }),
  };
  const asyncAdapter: BackendAdapter = {
    id: 'adapter-async',
    digest: backend.digest,
    verify: async () => ({ kind: 'skipped', reason: 'later' }),
  };

  it('registers, lists and resolves by language and fragment', () => {
    const registry = new BackendRegistry();
    registry.register({ lang: 'typescript', fragment: 'ts-switch-state', adapter });
    registry.register({ lang: 'java', fragment: 'java-switch-state', adapter: asyncAdapter });
    expect(registry.list().map((r) => r.adapterId)).toEqual(['adapter-async', 'adapter-1']);
    expect(registry.resolve(obligation())).toBe(adapter);
    expect(registry.resolve(obligation({ fragment: 'missing' }))).toBe('no-backend');
    expect(() =>
      registry.register({ lang: 'typescript', fragment: 'ts-switch-state', adapter }),
    ).toThrow(/already registered/);
  });

  it('turns a missing backend into skipped and forwards source context', async () => {
    const registry = new BackendRegistry();
    const missing = verifyWithRegistry(registry, obligation());
    expect(missing).toEqual({
      kind: 'skipped',
      reason: 'no backend registered for typescript/ts-switch-state',
    });
    registry.register({ lang: 'typescript', fragment: 'ts-switch-state', adapter });
    const context = { source: 'x', initial: 'idle', invariants: [] };
    const direct = await verifyWithRegistry(registry, obligation());
    expect(direct.kind).toBe('holds');
    const withContext = await verifyWithRegistry(registry, obligation(), context);
    expect(withContext).toEqual({ kind: 'holds', evidence: { ok: true } });
    registry.register({ lang: 'java', fragment: 'j', adapter: asyncAdapter });
    const skipped = await verifyWithRegistry(
      registry,
      obligation({ subject: { lang: 'java', file: 'A.java', symbol: 'M', hostRegistered: true } }),
      context,
    );
    expect(skipped.kind).toBe('skipped');
  });
});
