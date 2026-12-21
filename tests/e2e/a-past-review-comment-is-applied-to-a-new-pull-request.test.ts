// **The user story:** on an earlier pull request Bob left a review comment explaining a standard (for example,
// "`forEach(async …)` is fire-and-forget — use `await Promise.all(...map(...))`"), the author fixed it and the thread was
// accepted. Days later another author opens a pull request with the same defect; code-analyzer must leave a comment
// whose direction and standard match Bob's, citing the prior review.
//
// End-to-end acceptance through the public MCP registry and real SQLite across two process-like contexts: the first
// learns from the four real `ron-x5labs` comments on cal.com PR #8087 (MIT, provenance in the fixture), the second
// opens the same database after a restart and applies them to a new change. A rejected thread is learned too and must
// never be applied.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { createToolRegistry, ToolContextImpl } from '@code-analyzer/mcp';

import { fixedScratch } from './scratch-root.js';

interface Fixture {
  readonly reviewComments: readonly {
    readonly id: string;
    readonly pr: number;
    readonly commenter: string;
    readonly path: string;
    readonly line: number;
    readonly body: string;
    readonly createdAt: string;
    readonly outcome: string;
  }[];
}

const fixture = JSON.parse(
  readFileSync(join(process.cwd(), 'tests', 'fixtures', 'pr-coordination-real.json'), 'utf8'),
) as Fixture;

function bodyOf(
  result: Awaited<ReturnType<ReturnType<typeof createToolRegistry>['execute']>>,
): Record<string, unknown> {
  if (result.isError === true) throw new Error(`tool refused: ${String(result.content[0]?.text)}`);
  return JSON.parse(String(result.content[0]?.text)) as Record<string, unknown>;
}

const comments = fixture.reviewComments.map((entry) => ({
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
}));

const laterChange = (patch: string, path: string, author = 'carol') => ({
  repo: 'calcom/cal.com',
  number: 9200,
  title: 'Reschedule follow-up',
  author,
  baseRef: 'main',
  headRef: 'pr-9200',
  files: [{ path, patch }],
});

const DEFECT_PATCH = [
  '@@ -455,3 +455,6 @@ export async function handleCancelBooking() {',
  ' const bookingRefsFiltered = await loadBookingRefs();',
  '+  bookingRefsFiltered.forEach(async (booking) => {',
  '+    const calendar = await getCalendar(booking);',
  '+    await calendar.deleteEvent(booking.id);',
  '+  });',
].join('\n');

describe('a past review comment becomes the comment a later pull request receives', () => {
  const registry = createToolRegistry();
  const dir = fixedScratch('cross-pr-precedent');
  const database = join(dir, 'review-precedents.sqlite');

  it('learns from the earlier pull request and survives a restart', async () => {
    expect(registry.size).toBe(60);
    const first = new ToolContextImpl(new InMemoryGraphStore(), { precedentPath: database });
    const learned = bodyOf(
      await registry.execute('review_precedent', { action: 'learn', comments }, first, {
        profile: 'analysis',
      }),
    );
    expect(learned['learned']).toBe(4);

    // A rejected thread is recorded with its real outcome and must be refused on apply.
    const rejected = bodyOf(
      await registry.execute(
        'review_precedent',
        {
          action: 'learn',
          comments: [
            {
              ...comments[0]!,
              id: 'rejected-thread',
              outcome: 'rejected',
            },
          ],
        },
        first,
        { profile: 'analysis' },
      ),
    );
    expect(rejected['learned']).toBe(1);
    await first.closeSessionMemories();

    const second = new ToolContextImpl(new InMemoryGraphStore(), { precedentPath: database });
    const listed = bodyOf(
      await registry.execute(
        'review_precedent',
        { action: 'list', repo: 'calcom/cal.com' },
        second,
        {
          profile: 'analysis',
        },
      ),
    );
    expect(listed['count']).toBe(5);
    await second.closeSessionMemories();
  });

  it('leaves a comment with the same standard and direction for a new author, and refuses the rejected thread', async () => {
    const context = new ToolContextImpl(new InMemoryGraphStore(), { precedentPath: database });
    const body = bodyOf(
      await registry.execute(
        'review_precedent',
        {
          action: 'apply',
          repo: 'calcom/cal.com',
          prNumber: 9200,
          change: laterChange(
            DEFECT_PATCH,
            'packages/features/bookings/lib/handleCancelBooking.ts',
          ),
        },
        context,
        { profile: 'analysis' },
      ),
    );
    const suggestions = body['suggestions'] as {
      path: string;
      startLine: number;
      comment: string;
      standard: string;
      severity: string;
      precedent: { id: string; commenter: string; prNumber: number };
    }[];
    expect(suggestions.length).toBe(4);
    for (const suggestion of suggestions) {
      expect(suggestion.precedent.id).not.toBe('rejected-thread');
      expect(suggestion.precedent.commenter).toBe('ron-x5labs');
      expect(suggestion.precedent.prNumber).toBe(8087);
      expect(suggestion.path).toBe('packages/features/bookings/lib/handleCancelBooking.ts');
      expect(suggestion.startLine).toBe(456);
      expect(suggestion.severity).toBe('high');
      expect(suggestion.comment).toContain('@ron-x5labs flagged this on PR #8087');
      expect(suggestion.comment).toMatch(/Promise\.all|Apply the same pattern/);
      expect(suggestion.comment).toContain('forEach(async');
    }
    const skipped = body['skipped'] as { precedentId: string; reason: string }[];
    expect(skipped).toEqual([
      { precedentId: 'rejected-thread', reason: 'outcome rejected is not applied' },
    ]);
    await context.closeSessionMemories();
  });

  it('leaves no comment when the new change is clean, and works for the original author too', async () => {
    const context = new ToolContextImpl(new InMemoryGraphStore(), { precedentPath: database });
    const clean = bodyOf(
      await registry.execute(
        'review_precedent',
        {
          action: 'apply',
          repo: 'calcom/cal.com',
          prNumber: 9201,
          change: laterChange(
            '@@ -1,2 +1,3 @@\n context\n+await Promise.all(bookingRefsFiltered.map(deleteOne));',
            'packages/features/bookings/lib/handleCancelBooking.ts',
          ),
        },
        context,
        { profile: 'analysis' },
      ),
    );
    expect(clean['suggestions']).toEqual([]);
    expect((clean['skipped'] as unknown[]).length).toBeGreaterThan(0);

    const originalAuthor = bodyOf(
      await registry.execute(
        'review_precedent',
        {
          action: 'apply',
          repo: 'calcom/cal.com',
          prNumber: 9202,
          change: laterChange(
            DEFECT_PATCH,
            'packages/app-store/vital/lib/reschedule.ts',
            'CarinaWolli',
          ),
        },
        context,
        { profile: 'analysis' },
      ),
    );
    expect((originalAuthor['suggestions'] as unknown[]).length).toBe(4);
    await context.closeSessionMemories();
  });
});
