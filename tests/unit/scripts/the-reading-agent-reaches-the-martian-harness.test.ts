/**
 * **The reading agent reaches the Martian harness, and nothing about it is restated.** (R-320, §347)
 *
 * The R2 device (`find_callers` / `find_callees`, R-316, §339) lives in `ReviewAgent`, and the Martian harness only ever
 * built the five-lane `LLMReviewEngine`. **A paid confirmation of the device needs the harness to run the arm the
 * device is in** — so this file holds the wiring from the dispatch input to the artifact row to the same rule every
 * other optional arm on this board follows:
 *
 *   1. the dispatch input and the environment variable the harness reads, defaulting to the shipped lanes;
 *   2. the arm is built from the product's own published constants, not from copies in the harness;
 *   3. the repository the agent reads is a checkout at the pull request's head commit, with the API named as a
 *      fallback and counted;
 *   4. every finding is labelled `agent` and travels through the same emission gate and budget as the lanes.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const HARNESS = readFileSync(join(ROOT, '.github', 'scripts', 'run-martian-harness.mjs'), 'utf8');
const WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'martian-harness.yml'), 'utf8');

describe('the reading agent reaches the Martian harness', () => {
  it('reads MARTIAN_AGENT, defaults to the five lanes, and records the arm on the configuration', () => {
    expect(HARNESS).toContain("process.env['MARTIAN_AGENT'] ?? 'off'");
    expect(HARNESS).toContain("agent: AGENT ? 'on' : 'off'");
    // **The arm is recorded beside the options that produced it**, because an agent row and a lane row are two
    // products and a board that could not tell them apart would compare two reviewers as one.
    expect(HARNESS).toContain('agentArm: AGENT');
  });

  it('declares an agent dispatch input defaulting to off and passes it to the scoring step', () => {
    expect(WORKFLOW).toMatch(
      /agent:\n\s+description: '[^']*'\n\s+required: false\n\s+type: choice\n\s+default: 'off'\n\s+options: \['off', 'on'\]/u,
    );
    expect(WORKFLOW).toContain("MARTIAN_AGENT: ${{ inputs.agent || 'off' }}");
  });

  it('builds the arm from the product’s published constants rather than restating them', () => {
    expect(HARNESS).toContain(
      "await import('../../packages/intelligence/dist/review/agent/review-agent.js')",
    );
    expect(HARNESS).toContain('BASELINE_AGENT_OPTIONS');
    expect(HARNESS).toContain(
      "await import('../../packages/intelligence/dist/review/agent/budget.js')",
    );
    expect(HARNESS).toContain('DEFAULT_AGENT_LIMITS');
    expect(HARNESS).toContain(
      "await import('../../packages/intelligence/dist/review/agent/repository.js')",
    );
    // **No local copy of the arm's four keys or its defaults**: a second literal would drift from the measured arm.
    expect(HARNESS).not.toMatch(/maxFindingsPerFile:\s*3/u);
    expect(HARNESS).not.toMatch(/groupSize:\s*4/u);
  });

  it('checks the pull request out at the head commit it reads, with the API as a named fallback', () => {
    expect(HARNESS).toContain('pullCommits(pr.url, TOKEN)');
    expect(HARNESS).toContain("'clone'");
    expect(HARNESS).toContain('--filter=blob:none');
    expect(HARNESS).toContain('new DirectoryRepository(');
    expect(HARNESS).toContain('new MappedRepository(');
    expect(HARNESS).toContain('fetchFileAt(');
    // **`sectionsOf` returns `{path, diffText}`, not `lines`**: the first dispatch of this arm failed on that shape
    // before spending a call, so the map is pinned to the shape the helper actually returns.
    expect(HARNESS).toContain('sections.map((section) => [section.path, section.diffText])');
    expect(HARNESS).not.toContain('section.lines.join');
    // **A failed clone is counted rather than silently reviewed as nothing**, the rule the AACR arm already follows.
    expect(HARNESS).toContain('checkoutFailures');
    expect(HARNESS).toContain('noRepository');
  });

  it('labels every agent finding as the agent lane and passes it through the same emission gate and budget', () => {
    expect(HARNESS).toContain("lane: 'agent'");
    // **The gate runs over the agent's findings exactly as over the lanes' pre-cap pool**, because an arm that skipped
    // the emission profile would be a different product from `review pr --agent --emission ...`.
    expect(HARNESS).toMatch(/const rankedPool = AGENT\s+\? rankedOrder\s+:/u);
    expect(HARNESS).toContain(
      'const admitted = rankedPool.filter((finding) => admittedByProfile(finding));',
    );
    expect(HARNESS).toContain('emitted: posted.has(f)');
  });

  it('records what the agent spent and what it looked up in the artifact', () => {
    expect(HARNESS).toContain('callLookups');
    expect(HARNESS).toContain('callScanFiles');
    expect(HARNESS).toContain('callScanChars');
    expect(HARNESS).toContain('draftsFiled');
    expect(HARNESS).toContain('agentArm: AGENT');
  });
});
