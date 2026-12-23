// @code-analyzer/verify — the committed verification artifacts are recomputed by the gates on the
// Runner, and this test drives the real gate scripts through a child process. It holds the obligation
// partition, view invariants and mutation kill to their committed records, and proves --check refuses
// a drifted artifact.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');

function runGate(script: string, args: string[]): { ok: boolean; output: string } {
  try {
    const stdout = execFileSync(
      'pnpm',
      [
        'exec',
        'tsx',
        '--tsconfig',
        resolve(ROOT, 'tsconfig.tests.json'),
        resolve(ROOT, 'scripts', script),
        ...args,
      ],
      { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return { ok: true, output: stdout };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return { ok: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

describe('verification obligation gates are reproducible on the Runner at $0', () => {
  it('recomputes the capability cards and obligations from pinned inputs', () => {
    const result = runGate('verify-obligation-gate.mjs', [
      '--out',
      resolve(ROOT, 'benchmarks/verify-obligations.json'),
      '--check',
    ]);
    expect(result.ok, result.output).toBe(true);
    expect(result.output).toContain('34 cards');
    expect(result.output).toContain('false-proven=0');
    const artifact = JSON.parse(
      readFileSync(resolve(ROOT, 'benchmarks/verify-obligations.json'), 'utf8'),
    );
    expect(artifact.checks).toEqual({
      capabilityCardsComplete: true,
      falseProvenZero: true,
      obligationIdsDeterministic: true,
      emptyGapsRejected: true,
      unguaranteedAssumptionMarked: true,
    });
  });

  it('recomputes the view projection, from-chart checker, audit, fix delta and dashboard', () => {
    const result = runGate('verify-view-gate.mjs', [
      '--out',
      resolve(ROOT, 'benchmarks/verify-view.json'),
      '--page',
      resolve(ROOT, 'docs/verify-console.html'),
      '--check',
    ]);
    expect(result.ok, result.output).toBe(true);
    expect(result.output).toContain('view unchanged');
    expect(result.output).toContain('from-chart agrees');
    const artifact = JSON.parse(readFileSync(resolve(ROOT, 'benchmarks/verify-view.json'), 'utf8'));
    expect(artifact.checks).toMatchObject({
      viewEdgeCountUnchanged: true,
      viewVerdictKindUnchanged: true,
      numberedBugPath: true,
      fromChartCheckerAgree: true,
      againstOk: true,
      fixedResolved: true,
      selfContainedDashboard: true,
      interactiveDashboard: true,
      accessibleDashboard: true,
    });
  });

  it('recomputes the discover CLI run for eight languages and proves decisions gate the verdict', () => {
    const result = runGate('verify-discover-gate.mjs', [
      '--out',
      resolve(ROOT, 'benchmarks/verify-discover.json'),
      '--check',
    ]);
    expect(result.ok, result.output).toBe(true);
    expect(result.output).toContain('8 languages');
    expect(result.output).toContain('accepted grounds finding');
    const artifact = JSON.parse(
      readFileSync(resolve(ROOT, 'benchmarks/verify-discover.json'), 'utf8'),
    );
    expect(artifact.checks).toEqual({
      checkedLanguages: 8,
      listingHasNoVerdict: true,
      acceptedGroundsFinding: true,
      rejectedLeavesNoVerdict: true,
      templateRequiresExplicitAcceptance: true,
    });
    expect(Object.keys(artifact.languages).sort()).toEqual([
      'arkts',
      'groovy',
      'java',
      'javascript',
      'kotlin',
      'python',
      'swift',
      'typescript',
    ]);
    for (const lang of Object.values(artifact.languages) as {
      listed: { verdictKind: string | null };
      accepted: { exitCode: number; verdictKind: string; counterexample: string[] };
      rejected: { exitCode: number; verdictKind: string | null };
      template: {
        schema: string;
        allUndecided: boolean;
        exitCode: number;
        verdictKind: string | null;
      };
    }[]) {
      expect(lang.listed.verdictKind).toBeNull();
      expect(lang.accepted.exitCode).toBe(2);
      expect(lang.accepted.verdictKind).toBe('confirmed-finding');
      expect(lang.accepted.counterexample[0]?.toLowerCase()).toBe('idle');
      expect(lang.accepted.counterexample.length).toBeGreaterThanOrEqual(2);
      expect(lang.rejected.exitCode).toBe(0);
      expect(lang.rejected.verdictKind).toBeNull();
      expect(lang.template).toEqual({
        schema: 'code-analyzer/formal-decisions/1',
        allUndecided: true,
        exitCode: 0,
        verdictKind: null,
      });
    }
  });

  it('recomputes the verification cache for eight languages and proves warm hits, invalidation and timeouts', () => {
    const result = runGate('verify-cache-gate.mjs', [
      '--out',
      resolve(ROOT, 'benchmarks/verify-cache.json'),
      '--check',
    ]);
    expect(result.ok, result.output).toBe(true);
    expect(result.output).toContain('8 languages');
    expect(result.output).toContain('warm hit matches fresh');
    const artifact = JSON.parse(
      readFileSync(resolve(ROOT, 'benchmarks/verify-cache.json'), 'utf8'),
    );
    expect(artifact.checks).toEqual({
      checkedLanguages: 8,
      coldStoresHolds: true,
      warmHitMatchesFresh: true,
      sourceAndBackendInvalidate: true,
      findingsNeverCached: true,
      timeoutNeverStores: true,
      corruptCacheRefused: true,
    });
    expect(Object.keys(artifact.languages).sort()).toEqual([
      'arkts',
      'groovy',
      'java',
      'javascript',
      'kotlin',
      'python',
      'swift',
      'typescript',
    ]);
    for (const lang of Object.values(artifact.languages) as {
      keyPrefix: string;
      cold: { exitCode: number; stored: boolean };
      warm: {
        exitCode: number;
        hit: boolean;
        deliveryEqualsFresh: boolean;
        sarifEqualsFresh: boolean;
      };
      sourceMutation: { exitCode: number; hit: boolean; stored: boolean; keyChanged: boolean };
      backendChange: { exitCode: number; hit: boolean; stored: boolean; keyChanged: boolean };
      finding: { exitCode: number; stored: boolean; cacheUnchanged: boolean };
      timeout: { exitCode: number; stored: boolean; cacheWritten: boolean };
      boundary: { exitCode: number; hit: boolean; stored: boolean };
      corruptCacheRefused: boolean;
      tamperedEntryRefused: boolean;
    }[]) {
      expect(lang.keyPrefix).toMatch(/^[0-9a-f]{16}$/);
      expect(lang.cold).toEqual({ exitCode: 0, stored: true });
      expect(lang.warm).toEqual({
        exitCode: 0,
        hit: true,
        deliveryEqualsFresh: true,
        sarifEqualsFresh: true,
      });
      expect(lang.sourceMutation).toEqual({
        exitCode: 0,
        hit: false,
        stored: true,
        keyChanged: true,
      });
      expect(lang.backendChange).toEqual({
        exitCode: 0,
        hit: false,
        stored: true,
        keyChanged: true,
      });
      expect(lang.finding).toEqual({ exitCode: 2, stored: false, cacheUnchanged: true });
      expect(lang.timeout).toEqual({ exitCode: 1, stored: false, cacheWritten: false });
      expect(lang.boundary).toEqual({ exitCode: 0, hit: false, stored: true });
      expect(lang.corruptCacheRefused).toBe(true);
      expect(lang.tamperedEntryRefused).toBe(true);
    }
  });

  it('recomputes spec discovery for eight languages and proves acceptance is required', () => {
    const result = runGate('verify-spec-gate.mjs', [
      '--out',
      resolve(ROOT, 'benchmarks/verify-spec.json'),
      '--check',
    ]);
    expect(result.ok, result.output).toBe(true);
    expect(result.output).toContain('8 languages');
    expect(result.output).toContain('acceptance required');
    const artifact = JSON.parse(readFileSync(resolve(ROOT, 'benchmarks/verify-spec.json'), 'utf8'));
    expect(artifact.checks).toEqual({
      checkedLanguages: 8,
      allCandidatesAcceptedOnly: true,
      undecidedAndRejectedHold: true,
      acceptedFindingsGrounded: true,
      commentedAssertionsIgnored: true,
    });
    expect(Object.keys(artifact.languages).sort()).toEqual([
      'arkts',
      'groovy',
      'java',
      'javascript',
      'kotlin',
      'python',
      'swift',
      'typescript',
    ]);
  });

  it('kills the mutated finding, rejects proof holes and scans every committed document', () => {
    const mutation = runGate('verify-mutation-gate.mjs', [
      '--out',
      resolve(ROOT, 'benchmarks/verify-mutation.json'),
      '--check',
    ]);
    expect(mutation.ok, mutation.output).toBe(true);
    expect(mutation.output).toContain('mutation killed');

    const trust = runGate('verify-trust-gate.mjs', [
      '--out',
      resolve(ROOT, 'benchmarks/verify-trust.json'),
      '--check',
    ]);
    expect(trust.ok, trust.output).toBe(true);
    expect(trust.output).toContain('8 rejected');

    // The e2e suite writes README.md into git-ignored `.cache/test-scratch` while this gate walks the checkout;
    // a scratch checkout is not a committed document, so its presence must not change the scan.
    const scratch = resolve(ROOT, '.cache/test-scratch/claim-gate-probe/README.md');
    mkdirSync(resolve(scratch, '..'), { recursive: true });
    writeFileSync(scratch, '# scratch fixture\n', 'utf8');
    try {
      const claims = runGate('verify-claim-gate.mjs', [
        '--out',
        resolve(ROOT, 'benchmarks/verify-claims.json'),
        '--check',
      ]);
      expect(claims.ok, claims.output).toBe(true);
      expect(claims.output).toContain('4 negative controls rejected');
    } finally {
      rmSync(scratch, { force: true });
    }
  });
});
