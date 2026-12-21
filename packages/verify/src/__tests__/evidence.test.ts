import { describe, expect, it } from 'vitest';

import {
  buildCapabilityCards,
  buildReceipt,
  cacheHit,
  cacheKey,
  claimGate,
  fourLabel,
  fourLabelReport,
  maintain,
  nextSyncMarker,
  trustGate,
  VerdictLedger,
  verifyChecksums,
  verifyReceipt,
  withinBudget,
  type CapabilityCard,
} from '../index.js';

const backend = {
  id: 'in-repo-formal',
  digest: 'a'.repeat(64),
  source: 'repo',
  kind: 'in-repo' as const,
};

describe('trust gate', () => {
  it('accepts a trusted, byte-identical spec and rejects every proof hole', () => {
    const ok = trustGate({ specText: 'TRUSTED: finite states', sourceHash: 'h', releaseHash: 'h' });
    expect(ok).toEqual({ ok: true, violations: [], trustedNoteCount: 0 });
    expect(
      trustGate({
        specText: 'theorem T',
        sourceHash: 'h',
        releaseHash: 'h',
        trustedNotes: ['assumption A1'],
      }),
    ).toMatchObject({ ok: true, trustedNoteCount: 1 });

    for (const hole of [
      'assume x',
      'admit y',
      'sorry',
      'axiom z',
      '{:verify false}',
      'decreases *',
    ]) {
      const verdict = trustGate({
        specText: hole,
        sourceHash: 'h',
        releaseHash: 'h',
        trustedNotes: ['n'],
      });
      expect(verdict.ok, hole).toBe(false);
      expect(verdict.violations.some((v) => v.startsWith('forbidden proof hole'))).toBe(true);
    }
  });

  it('rejects hash drift and a missing trusted note', () => {
    expect(
      trustGate({ specText: 'TRUSTED: x', sourceHash: 'a', releaseHash: 'b' }).violations,
    ).toContain('source bytes differ from the released bytes');
    const noNote = trustGate({ specText: 'plain', sourceHash: 'h', releaseHash: 'h' });
    expect(noNote).toEqual({
      ok: false,
      violations: ['no TRUSTED note records the trusted boundary'],
      trustedNoteCount: 0,
    });
  });
});

describe('verdict ledger', () => {
  it('records a green rerun and refuses a positive row on a non-zero exit', () => {
    const ledger = new VerdictLedger();
    const line = ledger.append({
      obligationId: 'o1',
      status: 'formally-verified',
      evidence: 'exit=0',
      exitCode: 0,
      durationMs: 12,
      tool: 'z3',
      sourceDigest: 'sha',
    });
    expect(JSON.parse(line)).toMatchObject({ obligationId: 'o1', status: 'formally-verified' });
    expect(() =>
      ledger.append({
        obligationId: 'o2',
        status: 'formally-verified',
        evidence: 'exit=1',
        exitCode: 1,
        durationMs: 1,
        tool: 'z3',
        sourceDigest: 'sha',
      }),
    ).toThrow(/non-zero exit code/);
    for (const status of ['verifier-failed', 'skipped', 'timeout', 'refused'] as const) {
      ledger.append({
        obligationId: status,
        status,
        evidence: 'recorded',
        exitCode: 1,
        durationMs: 1,
        tool: 'z3',
        sourceDigest: 'sha',
      });
    }
    expect(ledger.count('formally-verified')).toBe(1);
    expect(ledger.count('timeout')).toBe(1);
    expect(ledger.rows()).toHaveLength(5);
    expect(ledger.toJsonl().split('\n')).toHaveLength(5);
  });
});

describe('four labels', () => {
  it('maps verdict kinds without promoting unproven results', () => {
    expect(fourLabel('holds')).toBe('checked');
    expect(fourLabel('confirmed-finding')).toBe('checked');
    expect(fourLabel('confirmed-liveness-finding')).toBe('checked');
    expect(fourLabel('holds', { frontendSoundness: true, backendSoundness: true })).toBe('proven');
    expect(fourLabel('holds', { frontendSoundness: true, backendSoundness: false })).toBe(
      'checked',
    );
    expect(fourLabel('model-false-positive')).toBe('tested');
    expect(fourLabel('disagree')).toBe('tested');
    expect(fourLabel('budget-exceeded')).toBe('tested');
    expect(fourLabel('skipped')).toBe('trusted');
    expect(fourLabel('timeout')).toBe('trusted');
    expect(fourLabel('refused')).toBe('trusted');
    expect(fourLabel('schema-checked')).toBe('checked');
    expect(fourLabel('checked')).toBe('checked');
    expect(fourLabel('proven')).toBe('checked');
    expect(fourLabel('proven', { frontendSoundness: true, backendSoundness: true })).toBe('proven');
    expect(fourLabel('trusted/no-backend')).toBe('trusted');
    expect(fourLabel('not-applicable')).toBe('not-applicable');
    expect(() => fourLabel('mystery')).toThrow(/unknown verdict kind/);
  });

  it('reports false-proven and refuses a strict report that contains one', () => {
    const cards = buildCapabilityCards();
    const ledger = new VerdictLedger();
    ledger.append({
      obligationId: 'o',
      status: 'formally-verified',
      evidence: 'ok',
      exitCode: 0,
      durationMs: 1,
      tool: 't',
      sourceDigest: 's',
    });
    const report = fourLabelReport(cards, ledger);
    expect(report).toMatchObject({ falseProven: 0, ledgerVerified: 1, ok: true });
    expect(report.cards.find((c) => c.lang === 'typescript')?.label).toBe('checked');
    expect(report.cards.find((c) => c.lang === 'pdf')?.label).toBe('not-applicable');

    const falseCard: CapabilityCard = {
      ...cards[0]!,
      lang: 'ghost',
      trust: 'proven',
      soundness: undefined,
    };
    const partialCard: CapabilityCard = {
      ...cards[0]!,
      lang: 'half',
      trust: 'proven',
      soundness: { frontend: true, backend: false },
    };
    const provenCard: CapabilityCard = {
      ...cards[0]!,
      lang: 'solid',
      trust: 'proven',
      soundness: { frontend: true, backend: true },
    };
    const mixed = fourLabelReport([...cards, falseCard, partialCard, provenCard], ledger);
    expect(mixed).toMatchObject({ falseProven: 2, ok: false });
    expect(mixed.cards.find((c) => c.lang === 'solid')?.label).toBe('proven');
    expect(mixed.cards.find((c) => c.lang === 'half')?.label).toBe('checked');
    expect(() => fourLabelReport([falseCard], ledger, { strict: true })).toThrow(
      /false-proven = 1/,
    );
  });
});

describe('claim gate', () => {
  it('passes honest prose and rejects every universal over-claim', () => {
    expect(claimGate('checked for the declared finite-state fragment; false-proven = 0')).toEqual(
      [],
    );
    expect(claimGate('measured at zero false positives on the 513-case benchmark')).toEqual([]);
    const samples = [
      'all supported languages are proven',
      'every programming language is formally verified',
      '33 languages are proven',
      '34 languages proven',
      'proven for all supported languages',
      'guarantees zero vulnerabilities',
      'zero false positives across all projects',
      'formally verified for all inputs',
      '100% sound',
      '100% proven',
    ];
    for (const sample of samples) {
      expect(claimGate(sample).length, sample).toBeGreaterThan(0);
    }
  });
});

describe('receipts', () => {
  it('builds and verifies a deterministic digest and rejects tampering', () => {
    const receipt = buildReceipt({
      obligationId: 'o1',
      verdict: 'holds',
      sourceSha: 'sha',
      backend,
      evidence: { ok: true },
      tcbSigner: 'release-key',
    });
    expect(receipt.schema).toBe('code-analyzer/verify-receipt/1');
    expect(receipt.tcbSigner).toBe('release-key');
    expect(verifyReceipt(receipt)).toBe(true);
    expect(verifyReceipt({ ...receipt, sourceSha: 'tampered' })).toBe(false);
    const unassigned = buildReceipt({
      obligationId: 'o1',
      verdict: 'holds',
      sourceSha: 'sha',
      backend,
      evidence: { ok: true },
    });
    expect(unassigned.tcbSigner).toBe('unassigned');
  });
});

describe('cache, budget, provisioning and maintenance', () => {
  it('invalidates a cache key when any component changes', () => {
    const key = cacheKey('o1', 's1', 'b1');
    expect(key).toBe(cacheKey('o1', 's1', 'b1'));
    expect(key).not.toBe(cacheKey('o1', 's2', 'b1'));
    expect(cacheHit(key, key)).toBe(true);
    expect(cacheHit(undefined, key)).toBe(false);
    expect(cacheHit('other', key)).toBe(false);
  });

  it('turns an over-budget run into timeout and rejects negative budgets', () => {
    expect(withinBudget(9, 10)).toBe('ran');
    expect(withinBudget(10, 10)).toBe('ran');
    expect(withinBudget(11, 10)).toBe('timeout');
    expect(() => withinBudget(-1, 10)).toThrow(/non-negative/);
    expect(() => withinBudget(1, -1)).toThrow(/non-negative/);
  });

  it('checks checksums and names missing or mismatched files', () => {
    const manifest = { 'z3.wasm': 'aa', 'tla.jar': 'bb' };
    expect(verifyChecksums(manifest, (n) => (n === 'z3.wasm' ? 'aa' : 'bb'))).toEqual({
      ok: true,
      checked: 2,
      missing: [],
      mismatched: [],
    });
    expect(verifyChecksums(manifest, (n) => (n === 'z3.wasm' ? 'aa' : undefined))).toMatchObject({
      ok: false,
      missing: ['tla.jar'],
    });
    expect(verifyChecksums(manifest, (n) => (n === 'z3.wasm' ? 'wrong' : 'bb'))).toMatchObject({
      ok: false,
      mismatched: ['z3.wasm'],
    });
  });

  it('separates unchanged, updated, moved and missing anchors', () => {
    const anchors = [{ file: 'a.ts', line: 2, text: 'case x: state = y' }];
    const before = 'a\ncase x: state = y\nc';
    expect(maintain(before, before, anchors)).toEqual({ status: 'in sync', broken: [] });
    expect(maintain(before, `${before}\nd`, anchors)).toEqual({ status: 'updated', broken: [] });
    expect(maintain(before, `case x: state = y\nc\na`, anchors).status).toBe('bug');
    const blocked = maintain(before, 'a\nX\nc', anchors);
    expect(blocked.status).toBe('blocked');
    expect(blocked.broken).toEqual(anchors);
    expect(maintain('a\nb', 'a', [{ file: 'a.ts', line: 5, text: 'gone' }]).status).toBe('blocked');
    expect(nextSyncMarker('old', { status: 'in sync', broken: [] }, 'new')).toBe('new');
    expect(nextSyncMarker('old', { status: 'updated', broken: [] }, 'new')).toBe('new');
    expect(nextSyncMarker('old', blocked, 'new')).toBe('old');
    expect(nextSyncMarker('old', { status: 'bug', broken: anchors }, 'new')).toBe('old');
  });
});
