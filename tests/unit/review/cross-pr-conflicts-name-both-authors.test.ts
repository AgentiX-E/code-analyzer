// Cross-PR coordination: the user story is two authors opening concurrent pull requests whose changes collide.
//
// Every assertion below runs against the product's public deterministic core. The real-patch case reads two actual
// cal.com pull requests (#7232 by CarinaWolli and #8087 by emrysal, MIT, SHAs in the fixture provenance) and checks
// that the overlapping base lines in `handleCancelBooking.ts` produce one conflict and one notification per author.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  codeTokens,
  detectCrossPrConflicts,
  parsePrFilePatches,
} from '@code-analyzer/intelligence';

import type { PullRequestChange } from '@code-analyzer/shared';

interface Fixture {
  readonly provenance: {
    readonly repo: string;
    readonly license: string;
    readonly retrievedAt: string;
  };
  readonly pullRequests: readonly PullRequestChange[];
}

const fixture = JSON.parse(
  readFileSync(resolve(process.cwd(), 'tests', 'fixtures', 'pr-coordination-real.json'), 'utf8'),
) as Fixture;

function change(
  overrides: Partial<PullRequestChange> & { readonly patch?: string },
): PullRequestChange {
  const { patch, ...rest } = overrides;
  return {
    repo: 'acme/widgets',
    number: 1,
    title: 'Add feature',
    author: 'alice',
    baseRef: 'main',
    headRef: 'feature-1',
    files: [
      { path: 'src/app.ts', patch: patch ?? '@@ -1,3 +1,3 @@\n context\n-old\n+new\n context' },
    ],
    ...rest,
  };
}

describe('the real cal.com pull requests', () => {
  const report = detectCrossPrConflicts(fixture.pullRequests);

  it('names the overlapping base lines as a merge conflict', () => {
    expect(report.checkedPairs).toBe(1);
    expect(report.skippedPairs).toEqual([]);
    expect(report.conflicts).toHaveLength(1);
    const conflict = report.conflicts[0]!;
    expect(conflict.kind).toBe('merge_conflict');
    expect(conflict.severity).toBe('high');
    expect(conflict.confidence).toBe(0.95);
    expect(conflict.paths).toContain('packages/features/bookings/lib/handleCancelBooking.ts');
    expect(conflict.evidence.some((line) => line.includes('base lines'))).toBe(true);
  });

  it('produces one notification for each author naming the other pull request', () => {
    expect(report.notifications).toHaveLength(2);
    const recipients = report.notifications.map((entry) => entry.recipient).sort();
    expect(recipients).toEqual(['CarinaWolli', 'emrysal']);
    for (const notification of report.notifications) {
      expect(notification.message).toContain(`@${notification.recipient}`);
      expect(notification.message).toContain('conflicts with PR #');
      expect(notification.message).toContain(notification.counterpart.author);
      expect(notification.suggestedAction).toContain('Rebase');
    }
  });
});

describe('parsePrFilePatches', () => {
  it('keeps base and new coordinates separate and tracks added, removed and context lines', () => {
    const parsed = parsePrFilePatches([
      {
        path: 'src/a.ts',
        patch: [
          '--- a/src/a.ts',
          '+++ b/src/a.ts',
          '@@ -10,4 +10,5 @@ function f() {',
          ' const x = 1;',
          '-const total = 2;',
          '+const total = 3;',
          '+const extra = 4;',
          ' return x + y;',
          ' }',
        ].join('\n'),
      },
    ]);
    expect(parsed).toHaveLength(1);
    const file = parsed[0]!;
    expect(file.hunks).toHaveLength(1);
    const hunk = file.hunks[0]!;
    expect([hunk.oldStart, hunk.oldEnd, hunk.newStart, hunk.newEnd]).toEqual([10, 13, 10, 14]);
    expect(hunk.added).toEqual([
      { text: 'const total = 3;', line: 11 },
      { text: 'const extra = 4;', line: 12 },
    ]);
    expect(file.removed).toEqual(['const total = 2;']);
    expect(file.addedDeclarations.has('total')).toBe(true);
    expect(file.addedDeclarations.has('extra')).toBe(true);
  });

  it('treats a bare hunk header as one line and ignores lines outside a hunk', () => {
    const parsed = parsePrFilePatches([
      { path: 'src/b.ts', patch: 'noise before\n@@ -1 +1 @@\n-old\n+new\n+++ literal plus\n' },
    ]);
    const hunk = parsed[0]!.hunks[0]!;
    expect([hunk.oldStart, hunk.oldEnd, hunk.newStart, hunk.newEnd]).toEqual([1, 1, 1, 1]);
    expect(parsed[0]!.added).toEqual([{ text: 'new', line: 1 }]);
  });

  it('collapses an empty old side to a single line and recognises Python and JavaScript declarations', () => {
    const parsed = parsePrFilePatches([
      {
        path: 'src/c.py',
        patch: '@@ -0,0 +1,2 @@\n+def compute_total(x):\n+def ab():\n+    return x',
      },
      {
        path: 'src/d.ts',
        patch: '@@ -1,1 +1,2 @@\n+export async function loadThing() {\n+  const cache = new Map();',
      },
    ]);
    expect(parsed[0]!.hunks[0]!.oldStart).toBe(0);
    expect(parsed[0]!.hunks[0]!.oldEnd).toBe(0);
    expect(parsed[0]!.addedDeclarations.has('compute_total')).toBe(true);
    expect(parsed[1]!.addedDeclarations.has('loadthing')).toBe(true);
    expect(parsed[1]!.addedDeclarations.has('cache')).toBe(true);
    expect(parsed[0]!.addedDeclarations.has('ab')).toBe(false);
  });

  it('treats an empty new side as a single line', () => {
    const parsed = parsePrFilePatches([{ path: 'src/e.ts', patch: '@@ -4,2 +0,0 @@\n-a\n-b' }]);
    const hunk = parsed[0]!.hunks[0]!;
    expect([hunk.oldStart, hunk.oldEnd, hunk.newStart, hunk.newEnd]).toEqual([4, 5, 0, 0]);
  });

  it('tokenises camelCase and snake_case while dropping keywords and short tokens', () => {
    expect(codeTokens('const handleCancelBooking = await bk_doThing(x)')).toEqual([
      'handle',
      'cancel',
      'booking',
      'thing',
    ]);
  });
});

describe('conflict kinds and pair filtering', () => {
  it('reports competing design when both pull requests declare the same symbol', () => {
    const report = detectCrossPrConflicts([
      change({
        number: 10,
        headRef: 'a',
        files: [{ path: 'src/one.ts', patch: '@@ -1,1 +1,2 @@\n+export function buildQuote() {}' }],
      }),
      change({
        number: 11,
        headRef: 'b',
        files: [
          { path: 'src/two.ts', patch: '@@ -1,1 +1,2 @@\n+export const buildQuote = () => {};' },
        ],
      }),
    ]);
    expect(report.conflicts).toHaveLength(1);
    expect(report.conflicts[0]).toMatchObject({
      kind: 'competing_design',
      severity: 'high',
      confidence: 0.85,
    });
    expect(report.conflicts[0]!.evidence[0]).toContain('buildquote');
  });

  it('reports semantic interference when shared tokens change in non-overlapping lines', () => {
    const report = detectCrossPrConflicts([
      change({
        number: 20,
        headRef: 'a',
        files: [
          {
            path: 'src/booking.ts',
            patch: '@@ -1,2 +1,3 @@\n context\n+const rescheduleBooking = true;\n context',
          },
        ],
      }),
      change({
        number: 21,
        headRef: 'b',
        files: [
          {
            path: 'src/booking.ts',
            patch:
              '@@ -80,2 +80,3 @@\n context\n+if (rescheduleBooking) await sendMail();\n context',
          },
        ],
      }),
    ]);
    expect(report.conflicts).toHaveLength(1);
    expect(report.conflicts[0]).toMatchObject({
      kind: 'semantic_interference',
      severity: 'medium',
    });
    expect(report.conflicts[0]!.confidence).toBe(0.6);
    expect(report.conflicts[0]!.paths).toEqual(['src/booking.ts']);
  });

  it('reports duplicate effort from similar titles', () => {
    const report = detectCrossPrConflicts([
      change({ number: 30, headRef: 'a', title: 'Async import of app store packages', files: [] }),
      change({ number: 31, headRef: 'b', title: 'Async import of store packages', files: [] }),
    ]);
    expect(report.conflicts).toHaveLength(1);
    expect(report.conflicts[0]).toMatchObject({ kind: 'duplicate_effort', severity: 'medium' });
    expect(report.conflicts[0]!.confidence).toBeGreaterThanOrEqual(0.5);
  });

  it('does not report empty titles as duplicates', () => {
    const report = detectCrossPrConflicts([
      change({ number: 32, headRef: 'a', title: 'a', files: [] }),
      change({ number: 33, headRef: 'b', title: 'b', files: [] }),
    ]);
    expect(report.conflicts).toEqual([]);
    expect(report.checkedPairs).toBe(1);
  });

  it('returns no conflict for disjoint pull requests', () => {
    const report = detectCrossPrConflicts([
      change({
        number: 40,
        headRef: 'a',
        title: 'Alpha change',
        files: [{ path: 'src/a.ts', patch: '@@ -1,1 +1,2 @@\n+export const alphaValue = 1;' }],
      }),
      change({
        number: 41,
        headRef: 'b',
        title: 'Omega change',
        files: [{ path: 'src/b.ts', patch: '@@ -1,1 +1,2 @@\n+export const omegaValue = 2;' }],
      }),
    ]);
    expect(report.conflicts).toEqual([]);
    expect(report.notifications).toEqual([]);
  });

  it('skips pairs from different repositories, the same pull request and stacked branches', () => {
    const report = detectCrossPrConflicts([
      change({ number: 50, headRef: 'a', repo: 'acme/one', title: 'a', files: [] }),
      change({ number: 51, headRef: 'b', repo: 'acme/two', title: 'b', files: [] }),
      change({
        number: 52,
        headRef: 'c',
        repo: 'acme/one',
        title: 'c',
        baseRef: 'feature-52',
        files: [],
      }),
      change({
        number: 53,
        headRef: 'refs/heads/feature-52',
        repo: 'acme/one',
        title: 'd',
        files: [],
      }),
    ]);
    const reasons = report.skippedPairs.map((pair) => pair.reason).sort();
    expect(reasons).toContain('different repository');
    expect(reasons).toContain('stacked branches');
    expect(report.conflicts).toEqual([]);
  });

  it('skips the same pull request supplied twice', () => {
    const report = detectCrossPrConflicts([
      change({ number: 60, headRef: 'a' }),
      change({ number: 60, headRef: 'b' }),
    ]);
    expect(report.skippedPairs).toEqual([
      {
        prA: expect.objectContaining({ number: 60 }),
        prB: expect.objectContaining({ number: 60 }),
        reason: 'same pull request',
      },
    ]);
    expect(report.checkedPairs).toBe(0);
  });

  it('sorts several conflicts and skipped pairs deterministically', () => {
    const patch = '@@ -5,2 +5,2 @@\n-a\n+b\n c';
    const report = detectCrossPrConflicts([
      change({ number: 81, headRef: 'c', author: 'carol', files: [{ path: 'src/x.ts', patch }] }),
      change({ number: 80, headRef: 'a', author: 'alice', files: [{ path: 'src/x.ts', patch }] }),
      change({ number: 82, headRef: 'b', author: 'bob', files: [{ path: 'src/x.ts', patch }] }),
    ]);
    expect(report.conflicts.map((entry) => [entry.prA.number, entry.prB.number])).toEqual([
      [80, 81],
      [80, 82],
      [81, 82],
    ]);
  });

  it('orders the pair by pull request number regardless of input order', () => {
    const report = detectCrossPrConflicts([
      change({
        number: 71,
        headRef: 'b',
        author: 'bob',
        files: [{ path: 'src/x.ts', patch: '@@ -5,2 +5,2 @@\n-a\n+b\n c' }],
      }),
      change({
        number: 70,
        headRef: 'a',
        author: 'alice',
        files: [{ path: 'src/x.ts', patch: '@@ -5,2 +5,2 @@\n-a\n+c\n c' }],
      }),
    ]);
    const conflict = report.conflicts[0]!;
    expect(conflict.prA.number).toBe(70);
    expect(conflict.prB.number).toBe(71);
    expect(report.notifications.map((entry) => entry.recipient).sort()).toEqual(['alice', 'bob']);
  });
});
