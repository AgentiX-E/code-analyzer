// **The user story:** a provider pull request and a consumer pull request are open in two different
// repositories, linked by an import edge. code-analyzer must map each pull request's blast radius across
// the topology and warn both authors about the conflict, naming both `repo#number` pull requests.
//
// This runs through the public MCP registry (`execute` under the `analysis` profile). The inputs are two
// real merged pull requests — pallets/flask #5499 (Josecespedesant) and pallets/werkzeug #3341 (davidism) —
// and the 49 real file-level import edges extracted from the released 3.0.3 checkouts (BSD-3-Clause, SHAs in
// `tests/fixtures/cross-repo-coordination-real.json`).

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { createToolRegistry } from '@code-analyzer/mcp';

import type { CrossRepoTopology, PullRequestChange } from '@code-analyzer/shared';

interface Fixture {
  readonly provenance: {
    readonly license: string;
    readonly topology: { readonly edgeCount: number };
  };
  readonly pullRequests: readonly PullRequestChange[];
  readonly topology: CrossRepoTopology;
}

const fixture = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'tests', 'fixtures', 'cross-repo-coordination-real.json'),
    'utf8',
  ),
) as Fixture;

function bodyOf(
  result: Awaited<ReturnType<ReturnType<typeof createToolRegistry>['execute']>>,
): Record<string, unknown> {
  if (result.isError === true) {
    throw new Error(`tool refused: ${String(result.content[0]?.text)}`);
  }
  return JSON.parse(String(result.content[0]?.text)) as Record<string, unknown>;
}

describe('cross-repository concurrent pull requests map blast radius and notify both authors', () => {
  const registry = createToolRegistry();

  it('is advertised to the analysis profile and counted in the registry', () => {
    expect(registry.size).toBe(56);
    expect(
      registry.listByProfile('analysis').some((tool) => tool.name === 'coordinate_cross_repo_prs'),
    ).toBe(true);
    expect(registry.authorize({ profile: 'analysis' }, 'coordinate_cross_repo_prs').allowed).toBe(
      true,
    );
  });

  it('returns the real blast radius, one contract race and one notification per author', async () => {
    const body = bodyOf(
      await registry.execute(
        'coordinate_cross_repo_prs',
        { changes: fixture.pullRequests, topology: fixture.topology },
        undefined,
        { profile: 'analysis' },
      ),
    );
    expect(fixture.provenance.topology.edgeCount).toBe(49);
    expect(body['checkedPairs']).toBe(1);
    expect(body['conflictCount']).toBe(1);
    expect(body['notificationCount']).toBe(2);

    const radii = body['blastRadii'] as {
      pr: { repo: string; number: number };
      totalAffected: number;
      severity: string;
      directImpact: { repo: string; score: number; viaSymbols: string[] }[];
    }[];
    expect(radii).toHaveLength(2);
    const flask = radii.find((entry) => entry.pr.repo === 'pallets/flask')!;
    const werkzeug = radii.find((entry) => entry.pr.repo === 'pallets/werkzeug')!;
    expect(flask.totalAffected).toBe(0);
    expect(flask.severity).toBe('none');
    expect(werkzeug.severity).toBe('high');
    expect(werkzeug.directImpact[0]!.repo).toBe('pallets/flask');
    expect(werkzeug.directImpact[0]!.score).toBe(0.75);
    expect(werkzeug.directImpact[0]!.viaSymbols).toContain('Response');

    const conflict = (
      body['conflicts'] as {
        kind: string;
        severity: string;
        evidence: string[];
        prA: { repo: string; number: number };
        prB: { repo: string; number: number };
      }[]
    )[0]!;
    expect(conflict.kind).toBe('contract_break_race');
    expect(conflict.severity).toBe('high');
    expect(conflict.evidence).toEqual([
      'pallets/werkzeug#3341 edits Response consumed by pallets/flask over import (src/werkzeug/wrappers/__init__.py -> src/flask/app.py)',
      'pallets/flask#5499 touches src/flask/app.py',
    ]);
    expect([conflict.prA.repo, conflict.prB.repo]).toEqual(['pallets/flask', 'pallets/werkzeug']);

    const notifications = body['notifications'] as {
      recipient: string;
      message: string;
      suggestedAction: string;
    }[];
    expect(notifications.map((entry) => entry.recipient).sort()).toEqual([
      'Josecespedesant',
      'davidism',
    ]);
    const toConsumer = notifications.find((entry) => entry.recipient === 'Josecespedesant')!;
    const toProvider = notifications.find((entry) => entry.recipient === 'davidism')!;
    expect(toConsumer.message).toContain('pallets/flask#5499');
    expect(toConsumer.message).toContain('pallets/werkzeug#3341 by @davidism');
    expect(toProvider.message).toContain('pallets/werkzeug#3341');
    expect(toProvider.message).toContain('pallets/flask#5499 by @Josecespedesant');
    expect(toConsumer.message).toContain(toConsumer.suggestedAction);
  });

  it('does not invent a conflict when the topology has no cross-repository edges', async () => {
    const body = bodyOf(
      await registry.execute(
        'coordinate_cross_repo_prs',
        { changes: fixture.pullRequests, topology: { edges: [] } },
        undefined,
        { profile: 'analysis' },
      ),
    );
    expect(body['conflicts']).toEqual([]);
    expect(body['notifications']).toEqual([]);
    const radii = body['blastRadii'] as { totalAffected: number; severity: string }[];
    for (const radius of radii) {
      expect(radius.totalAffected).toBe(0);
      expect(radius.severity).toBe('none');
    }
  });
});
