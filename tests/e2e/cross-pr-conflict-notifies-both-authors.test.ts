// **The user story:** Alice opens PR #1 and Bob opens PR #2 against the same base. Their changes collide in logic or
// design. code-analyzer must tell BOTH authors, naming the counterpart pull request and what to do about it.
//
// This is an end-to-end acceptance test through the public MCP registry (`execute` with the `analysis` profile), not a
// direct module call: a detector that works but is not advertised to an agent is invisible to the user. The inputs are
// two real cal.com pull requests (#7232 by CarinaWolli and #8087 by emrysal, MIT, SHAs in
// `tests/fixtures/pr-coordination-real.json`), whose patches overlap on base lines of `handleCancelBooking.ts`.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { createToolRegistry } from '@code-analyzer/mcp';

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

function bodyOf(
  result: Awaited<ReturnType<ReturnType<typeof createToolRegistry>['execute']>>,
): Record<string, unknown> {
  if (result.isError === true) throw new Error(`tool refused: ${String(result.content[0]?.text)}`);
  return JSON.parse(String(result.content[0]?.text)) as Record<string, unknown>;
}

describe('two authors whose concurrent pull requests conflict are both notified', () => {
  const registry = createToolRegistry();

  it('is advertised to the analysis profile and counted in the registry', async () => {
    expect(registry.size).toBe(60);
    expect(registry.listByProfile('analysis').some((tool) => tool.name === 'coordinate_prs')).toBe(
      true,
    );
    expect(registry.authorize({ profile: 'analysis' }, 'coordinate_prs').allowed).toBe(true);
  });

  it('returns one conflict and a notification addressed to each author on the real pair', async () => {
    const body = bodyOf(
      await registry.execute('coordinate_prs', { pullRequests: fixture.pullRequests }, undefined, {
        profile: 'analysis',
      }),
    );
    expect(body['checkedPairs']).toBe(1);
    expect(body['conflictCount']).toBeUndefined();
    const conflicts = body['conflicts'] as {
      kind: string;
      paths: string[];
      evidence: string[];
      suggestedAction: string;
    }[];
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.kind).toBe('merge_conflict');
    expect(conflicts[0]!.paths).toContain('packages/features/bookings/lib/handleCancelBooking.ts');

    const notifications = body['notifications'] as {
      recipient: string;
      recipientPr: { number: number; author: string };
      counterpart: { number: number; author: string };
      message: string;
      evidence: string[];
    }[];
    expect(notifications).toHaveLength(2);
    const toCarina = notifications.find((entry) => entry.recipient === 'CarinaWolli')!;
    const toEmrysal = notifications.find((entry) => entry.recipient === 'emrysal')!;
    expect(toCarina.message).toContain('@CarinaWolli');
    expect(toCarina.message).toContain('PR #8087 by @emrysal');
    expect(toEmrysal.message).toContain('@emrysal');
    expect(toEmrysal.message).toContain('PR #7232 by @CarinaWolli');
    expect(toCarina.evidence).toEqual(conflicts[0]!.evidence);
    expect(toEmrysal.message).toContain(conflicts[0]!.suggestedAction);
  });

  it('does not notify when the second pull request is stacked on the first', async () => {
    const original = fixture.pullRequests[0]!;
    const stacked: PullRequestChange = {
      ...fixture.pullRequests[1]!,
      number: 8088,
      baseRef: original.headRef,
      headRef: 'pr-8088-stacked',
    };
    const body = bodyOf(
      await registry.execute('coordinate_prs', { pullRequests: [original, stacked] }, undefined, {
        profile: 'analysis',
      }),
    );
    expect(body['conflicts']).toEqual([]);
    expect(body['notifications']).toEqual([]);
    const skipped = body['skippedPairs'] as { reason: string }[];
    expect(skipped[0]!.reason).toBe('stacked branches');
  });
});
