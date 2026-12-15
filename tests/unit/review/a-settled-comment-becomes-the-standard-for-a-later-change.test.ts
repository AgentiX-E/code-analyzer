// Review precedent reuse: a settled review comment becomes a standard applied to a later pull request.
//
// The real case reads four comments left by `ron-x5labs` on cal.com PR #8087 (MIT; provenance in the fixture) and a
// later change containing the same `forEach(async …)` shape. The assertions check that the new comment keeps the
// original commenter, pull request, standard and fix direction, and that refused or unrelated precedents never
// become suggestions.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  applyReviewPrecedents,
  extractReviewPrecedent,
  learnReviewPrecedents,
} from '@code-analyzer/intelligence';

import type { PrecedentCommentInput } from '@code-analyzer/intelligence';
import type { PullRequestChange, ReviewPrecedent } from '@code-analyzer/shared';

interface Fixture {
  readonly provenance: { readonly repo: string; readonly license: string };
  readonly reviewComments: readonly {
    readonly id: string;
    readonly pr: number;
    readonly commenter: string;
    readonly path: string;
    readonly line: number | null;
    readonly body: string;
    readonly createdAt: string;
    readonly outcome: PrecedentCommentInput['outcome'];
  }[];
}

const fixture = JSON.parse(
  readFileSync(resolve(process.cwd(), 'tests', 'fixtures', 'pr-coordination-real.json'), 'utf8'),
) as Fixture;

function commentInput(entry: Fixture['reviewComments'][number]): PrecedentCommentInput {
  return {
    id: entry.id,
    repo: 'calcom/cal.com',
    prNumber: entry.pr,
    sourceAuthor: 'emrysal',
    commenter: entry.commenter,
    path: entry.path,
    line: entry.line,
    body: entry.body,
    createdAt: entry.createdAt,
    outcome: entry.outcome,
  };
}

function laterChange(
  patch: string,
  path = 'packages/app-store/vital/lib/reschedule.ts',
): PullRequestChange {
  return {
    repo: 'calcom/cal.com',
    number: 9001,
    title: 'Reschedule booking',
    author: 'carol',
    baseRef: 'main',
    headRef: 'pr-9001',
    files: [{ path, patch }],
  };
}

describe('learning from the real cal.com review comments', () => {
  const precedents = learnReviewPrecedents(fixture.reviewComments.map(commentInput));

  it('extracts a structured async fire-and-forget precedent from each comment', () => {
    expect(precedents).toHaveLength(4);
    for (const precedent of precedents) {
      expect(precedent.category).toBe('async-fire-and-forget');
      expect(precedent.pattern).toBe(String.raw`\.forEach\(\s*async\b`);
      expect(precedent.standard).toContain('forEach(async');
      expect(precedent.direction).toMatch(/Promise\.all|Apply the same pattern/);
      expect(precedent.keywords).toEqual(expect.arrayContaining(['foreach', 'async', 'promise']));
      expect(precedent.commenter).toBe('ron-x5labs');
      expect(precedent.outcome).toBe('accepted');
    }
  });

  it('keeps provenance: pull request, path, line and symbol', () => {
    const first = precedents[0]!;
    expect(first.prNumber).toBe(8087);
    expect(first.path).toBe('packages/app-store/vital/lib/reschedule.ts');
    expect(first.startLine).toBe(125);
    expect(first.endLine).toBe(125);
    expect(precedents[1]!.symbol).toBe('forEach');
    expect(precedents[0]!.id).toBe('3833558876');
  });

  it('applies the accepted precedent to a later change with the same defect', () => {
    const change = laterChange(
      [
        '@@ -120,4 +120,8 @@ export async function rescheduleBooking() {',
        ' const bookingRefsFiltered = await loadRefs();',
        '+  bookingRefsFiltered.forEach(async (booking) => {',
        '+    const calendar = await getCalendar(booking);',
        '+    await calendar.deleteEvent(booking.id);',
        '+  });',
        ' }',
      ].join('\n'),
    );
    const report = applyReviewPrecedents({
      repo: 'calcom/cal.com',
      prNumber: 9001,
      change,
      precedents,
    });
    expect(report.considered).toBe(4);
    expect(report.skipped).toEqual([]);
    expect(report.suggestions).toHaveLength(4);
    for (const suggestion of report.suggestions) {
      expect(suggestion.path).toBe('packages/app-store/vital/lib/reschedule.ts');
      expect(suggestion.startLine).toBe(121);
      expect(suggestion.endLine).toBe(121);
      expect(suggestion.category).toBe('async-fire-and-forget');
      expect(suggestion.severity).toBe('high');
      expect(suggestion.pattern).toBe(String.raw`\.forEach\(\s*async\b`);
      expect(suggestion.comment).toContain('@ron-x5labs flagged this on PR #8087');
      expect(suggestion.comment).toContain('forEach(async');
      expect(suggestion.comment).toContain(
        'Applies here at packages/app-store/vital/lib/reschedule.ts:121',
      );
      expect(suggestion.score).toBeGreaterThanOrEqual(0.6);
      expect(suggestion.evidence[0]).toContain('matches pattern');
    }
  });

  it('refuses to apply when the new change does not contain the pattern', () => {
    const report = applyReviewPrecedents({
      repo: 'calcom/cal.com',
      prNumber: 9001,
      change: laterChange('@@ -1,1 +1,2 @@\n const ok = true;\n+await Promise.all(items.map(fn));'),
      precedents,
    });
    expect(report.suggestions).toEqual([]);
    expect(report.skipped).toHaveLength(4);
    for (const skipped of report.skipped) {
      expect(skipped.reason).toBe('no added line matched this precedent');
    }
  });

  it('refuses rejected and open threads, another repository and an invalid pattern', () => {
    const base = precedents[0]!;
    const report = applyReviewPrecedents({
      repo: 'calcom/cal.com',
      prNumber: 9001,
      change: laterChange('@@ -1,1 +1,2 @@\n+xs.forEach(async (x) => await x);'),
      precedents: [
        { ...base, id: 'rejected', outcome: 'rejected' },
        { ...base, id: 'open', outcome: 'open' },
        { ...base, id: 'other-repo', repo: 'acme/elsewhere' },
        { ...base, id: 'bad-pattern', pattern: '(' },
      ],
    });
    expect(report.suggestions).toEqual([]);
    expect(report.considered).toBe(1);
    expect(report.skipped.map((entry) => entry.reason).sort()).toEqual([
      'different repository',
      'invalid pattern',
      'outcome open is not applied',
      'outcome rejected is not applied',
    ]);
  });
});

describe('extraction outside the catalogue and severity boundaries', () => {
  const base: PrecedentCommentInput = {
    repo: 'acme/widgets',
    prNumber: 5,
    sourceAuthor: 'alice',
    commenter: 'bob',
    path: 'src/util.ts',
    line: 12,
    body: 'Please keep helper names descriptive.',
    createdAt: '2026-01-01T00:00:00Z',
    outcome: 'resolved',
  };

  it('falls back to a general precedent with generated id when no pattern or fix cue matches', () => {
    const precedent = extractReviewPrecedent(base);
    expect(precedent.id).toBe('acme/widgets#5:src/util.ts:12:bob');
    expect(precedent.category).toBe('general');
    expect(precedent.pattern).toBeNull();
    expect(precedent.symbol).toBeNull();
    expect(precedent.direction).toBe('Apply the reviewed standard before merging.');
    expect(precedent.standard).toBe('Please keep helper names descriptive.');
    expect(precedent.keywords).toContain('helper');
  });

  it('uses the first sentence as the fallback standard for an empty body', () => {
    const precedent = extractReviewPrecedent({ ...base, body: '', id: 'empty' });
    expect(precedent.standard).toBe('A prior review flagged this pattern.');
    expect(precedent.keywords).toEqual([]);
  });

  it('generates an id when the line is absent and prints a path-only prior location', () => {
    const precedent = extractReviewPrecedent({
      ...base,
      line: undefined,
      body: 'Keep helper names descriptive. Use a clear helper for each unit.',
    });
    expect(precedent.id).toBe('acme/widgets#5:src/util.ts:0:bob');
    expect(precedent.startLine).toBeNull();
    const change: PullRequestChange = {
      repo: 'acme/widgets',
      number: 80,
      title: 'Refactor',
      author: 'carol',
      baseRef: 'main',
      headRef: 'feature',
      files: [{ path: 'src/util.ts', patch: '@@ -1,1 +1,2 @@\n+const helper_names = 1;' }],
    };
    const report = applyReviewPrecedents({
      repo: 'acme/widgets',
      prNumber: 80,
      change,
      precedents: [
        { ...precedent, id: 'b-second' },
        { ...precedent, id: 'a-first' },
      ],
    });
    expect(report.suggestions.map((entry) => entry.precedent.id)).toEqual(['a-first', 'b-second']);
    expect(report.suggestions[0]!.comment).toContain('(src/util.ts):');
  });

  it('recognises a swallowed-error comment and keeps minor/medium severity cues', () => {
    const precedent = extractReviewPrecedent({
      ...base,
      id: 'swallow',
      line: null,
      body: '**[Minor] An empty catch swallows the error.**\nLog it with context.\nSame fix: `catch (error) { logger.warn(error); }`.',
    });
    expect(precedent.category).toBe('swallowed-error');
    expect(precedent.pattern).toBe(String.raw`catch\s*(?:\([^)]*\))?\s*\{\s*\}`);
    expect(precedent.startLine).toBeNull();
    expect(precedent.direction).toContain('Same fix');
    expect(precedent.symbol).toBeNull();
  });

  it('applies keyword-only precedents above the configured minimum and merges adjacent lines', () => {
    const precedent = extractReviewPrecedent({
      ...base,
      id: 'keyword',
      body: 'Keep helper names descriptive. Use a clear helper for each unit.',
    });
    const change: PullRequestChange = {
      repo: 'acme/widgets',
      number: 77,
      title: 'Refactor',
      author: 'carol',
      baseRef: 'main',
      headRef: 'feature',
      files: [
        {
          path: 'src/util.ts',
          patch: [
            '@@ -1,2 +1,5 @@',
            '+// helper names',
            '+const descriptive_helper = 1;',
            '+// gap line without overlap',
            '+// helper names descriptive helper',
          ].join('\n'),
        },
      ],
    };
    const report = applyReviewPrecedents({
      repo: 'acme/widgets',
      prNumber: 77,
      change,
      precedents: [precedent],
    });
    expect(report.suggestions).toHaveLength(2);
    expect(report.suggestions[0]!.comment).toContain('src/util.ts:1-2');
    expect(report.suggestions[0]!.evidence[0]).toContain('shares keywords');
    expect(report.suggestions[0]!.severity).toBe('medium');
    expect(report.suggestions[1]!.startLine).toBe(4);
  });

  it('drops a keyword-only match below the requested score and emits low severity for minor comments', () => {
    const precedent = extractReviewPrecedent({
      ...base,
      id: 'keyword-minor',
      body: '**[Minor]** Keep helper names descriptive. Use a clear helper for each unit.',
    });
    const change: PullRequestChange = {
      repo: 'acme/widgets',
      number: 78,
      title: 'Refactor',
      author: 'carol',
      baseRef: 'main',
      headRef: 'feature',
      files: [{ path: 'src/util.ts', patch: '@@ -1,1 +1,2 @@\n+const helper_names = 1;' }],
    };
    const low = applyReviewPrecedents({
      repo: 'acme/widgets',
      prNumber: 78,
      change,
      precedents: [precedent],
    });
    expect(low.suggestions).toHaveLength(1);
    expect(low.suggestions[0]!.severity).toBe('low');
    const strict = applyReviewPrecedents({
      repo: 'acme/widgets',
      prNumber: 78,
      change,
      precedents: [precedent],
      minScore: 0.99,
    });
    expect(strict.suggestions).toEqual([]);
    expect(strict.skipped[0]!.reason).toBe('no added line matched this precedent');
  });

  it('truncates a long matched line and prints a multi-line prior location', () => {
    const precedent: ReviewPrecedent = {
      ...extractReviewPrecedent({
        ...base,
        id: 'long',
        body: '**[Blocking] `forEach(async)` is fire-and-forget.**\nReplace with `await Promise.all(...)`.',
      }),
      startLine: 100,
      endLine: 104,
    };
    const longLine = `+items.forEach(async (item) => { ${'x'.repeat(160)} });`;
    const report = applyReviewPrecedents({
      repo: 'acme/widgets',
      prNumber: 79,
      change: laterChange(`@@ -1,1 +1,2 @@\n${longLine}`, 'src/loop.ts'),
      precedents: [precedent],
    });
    expect(report.suggestions).toHaveLength(1);
    expect(report.suggestions[0]!.comment).toContain('src/util.ts:100-104');
    expect(report.suggestions[0]!.comment).toContain('Applies here at src/loop.ts:1');
    expect(report.suggestions[0]!.comment).toContain('…`');
    expect(report.suggestions[0]!.severity).toBe('high');
  });
});
