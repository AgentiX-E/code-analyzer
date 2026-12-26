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
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { profileIndex } from '../../../scripts/lib/corpus-profile.mjs';
import { matchingOf } from '../../../scripts/lib/judge-matrix.mjs';
import { goldenCategoriesOf } from '../../../scripts/martian-pooled-price.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const HARNESS = readFileSync(join(ROOT, '.github', 'scripts', 'run-martian-harness.mjs'), 'utf8');
const WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'martian-harness.yml'), 'utf8');
const HARNESS_JSON = (): any =>
  JSON.parse(readFileSync(join(ROOT, 'benchmarks', 'martian-harness-agent.json'), 'utf8'));
const MATRIX = (): any =>
  JSON.parse(readFileSync(join(ROOT, 'benchmarks', 'martian-pool-matrix-agent.json'), 'utf8'));
const RECORD = (): any =>
  JSON.parse(readFileSync(join(ROOT, 'benchmarks', 'martian-field-agent.json'), 'utf8'));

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

describe('the reading agent reading is declared on both denominators', () => {
  it('records the arm, its acceptance counters and the committed readback', () => {
    const harness = HARNESS_JSON();
    expect(harness.configuration.agent).toBe('on');
    expect(harness.prsScored).toBe(50);
    expect(harness.prsWithoutDiff).toBe(0);
    expect(harness.agentArm.counters.pulls).toBe(50);
    expect(harness.agentArm.counters.checkoutFailures).toBe(0);
    expect(harness.agentArm.counters.noRepository).toBe(0);
    expect(harness.agentArm.counters.callLookups).toBeGreaterThan(0);
    expect(harness.generationSpend.failures).toBe(0);
    const comparison = JSON.parse(
      readFileSync(join(ROOT, 'benchmarks', 'martian-pool-comparison-agent.json'), 'utf8'),
    );
    expect(comparison.prsScored).toBe(50);
    expect(comparison.judgeUnanswered).toBe(0);
    expect(comparison.judgedPairs).toBe(1153);
    const record = RECORD();
    expect(record.run.id).toBe('51220834459');
    expect(record.configuration.agent).toBe('on');
    expect(record.rows.find((row: any) => row.isOurs)).toMatchObject({
      candidates: 247,
      tp: 80,
      fp: 167,
      fn: 93,
      goldens: 173,
    });
    expect(() =>
      execFileSync(
        'node',
        ['scripts/martian-field.mjs', '--check', 'benchmarks/martian-field-agent.json'],
        { cwd: ROOT, encoding: 'utf8' },
      ),
    ).not.toThrow();
  });

  it('recomputes the Core-158 row from the matrix and the committed golden categories', () => {
    const matrix = MATRIX();
    const categories = goldenCategoriesOf(join(ROOT, 'benchmarks', 'martian', 'golden_comments'));
    let emitted = 0;
    let coreTp = 0;
    let coreGoldens = 0;
    for (const [url, entry] of Object.entries<any>(matrix.prs)) {
      const rows = entry.tools['agentix-e'].rows.filter((row: any) => row.emitted !== false);
      emitted += rows.length;
      const core = profileIndex(categories[url] ?? [], 'core');
      coreGoldens += core.size;
      const remapped = rows.map((row: any) => ({
        matches: (row.matches ?? [])
          .map((golden: number) => core.get(golden))
          .filter((golden: number | undefined) => golden !== undefined),
      }));
      coreTp += matchingOf(remapped).truePositives;
    }
    expect(emitted).toBe(247);
    expect(coreGoldens).toBe(158);
    expect(coreTp).toBe(78);
    const precision = coreTp / emitted;
    const recall = coreTp / coreGoldens;
    const f1 = (2 * precision * recall) / (precision + recall);
    expect(precision).toBeCloseTo(0.3158, 4);
    expect(recall).toBeCloseTo(0.4937, 4);
    expect(f1).toBeCloseTo(0.3852, 4);
  });
});

describe('the harness sums the falsifier ledger into the artifact counters (R-350, §416)', () => {
  it('records what the filter proposed, refused and wrote beside the count it removed', () => {
    // **The product's ledger already carries the falsifier's `filterReport`** (`proposed`, `rejected`, `replyChars`);
    // before R-350 the harness summed only `filtered` (the removed count), so an artifact could not tell a filter that
    // refused unprovable claims from one that found nothing wrong. The three sums make that auditable from the file.
    expect(HARNESS).toContain('filterProposed += outcome.ledger.filterReport.proposed');
    expect(HARNESS).toContain('filterRejected += outcome.ledger.filterReport.rejected');
    expect(HARNESS).toContain('filterReplyChars += outcome.ledger.filterReport.replyChars');
    expect(HARNESS).toMatch(/filterProposed:\s*0,/u);
    expect(HARNESS).toMatch(/filterRejected:\s*0,/u);
    expect(HARNESS).toMatch(/filterReplyChars:\s*0,/u);
    // The shipped filter stays on and its removal count keeps its own name.
    expect(HARNESS).toContain('agentCounters.filtered += outcome.ledger.filtered');
  });
});
