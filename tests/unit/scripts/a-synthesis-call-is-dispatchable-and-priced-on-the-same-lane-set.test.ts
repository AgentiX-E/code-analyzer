// @code-analyzer/code-analyzer — R-180's synthesis call is a dispatchable arm priced against a banked same-lane arm
//
// **A registered claim that cannot be dispatched is a paragraph in a document.** §183 / R-180 registers SWR-Bench's
// multi-review aggregation: the n lanes' findings are concatenated and one further call decides which survive. This
// file is the wiring that makes it a run. It differs from R-179 in one structural way that this file pins down: the
// device is a POST-ranking call over one lane set, not a lane substitution, so the paired arms share `laneSet` and vary
// only `synthesis` - the device-price tool must be able to name that key.
//
// **Why the comparison is `reviewer` on both arms.** The banked R-178 artifact was bought on `reviewer` at six calls;
// a synthesis arm on `reviewer` differs from it in exactly `synthesis` (the banked artifact predates the field), so the
// delta is one call and not a lane change or a change of bill.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { planMatrix } from '../../../.github/scripts/aacr-plan-matrix.mjs';
import { priceDevice } from '../../../scripts/lib/device-price.mjs';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'aacr-bench.yml'), 'utf8');
const BENCH = readFileSync(join(ROOT, '.github', 'scripts', 'aacr-bench.mjs'), 'utf8');

describe('the synthesis call arm', () => {
  it('is a value a dispatch can choose, without moving the published default', () => {
    const options = /synthesis:[\s\S]*?options:\s*\[([^\]]*)\]/u.exec(WORKFLOW);
    expect(options, 'the workflow no longer declares synthesis options in one list').not.toBeNull();
    expect(options![1]).toContain("'on'");
    expect(options![1]).toContain("'off'");
    // **Its pair stays in the planner**, exactly as `pair-stateful` does: an option whose pair step never fires
    // uploads an arm nobody downloads.
    expect(options![1]).not.toContain("'pair-synthesis'");
    expect(WORKFLOW).toMatch(/synthesis:\n(?:.*\n)*?\s+default: 'off'/u);
    // The env reaches the harness by name.
    expect(WORKFLOW).toContain('AACR_SYNTHESIS: ${{ inputs.synthesis');
  });

  it('has a single arm and an equipollent pair in the planner', () => {
    const arm = planMatrix({ synthesis: 'on' });
    expect(arm).toHaveLength(1);
    expect(arm[0]!['synthesis']).toBe('on');
    // **The single arm must be priced against the banked reviewer artifact.** A `shipped` (five-lane) arm would
    // differ from R-178 in both `laneSet` and `synthesis`, and `device-price` refuses a two-key delta - the device
    // would be bought but unpriceable, which is a bill for a number nobody can read.
    expect(arm[0]!['lane_set']).toBe('reviewer');
    const pair = planMatrix({ synthesis: 'pair-synthesis' });
    expect(pair).toHaveLength(2);
    expect(pair[0]!['lane_set']).toBe('reviewer');
    expect(pair[1]!['lane_set']).toBe('reviewer');
    // **Both arms hold the lane set fixed**: the device is the call, so lane_set cannot be the varied key.
    const differing = Object.keys(pair[0]!).filter((key) => pair[0]![key] !== pair[1]![key]);
    expect(differing).toEqual(['synthesis']);
  });

  it('is read by the harness as one switch after ranking, before judging', () => {
    expect(BENCH).toMatch(/AACR_SYNTHESIS/u);
    expect(BENCH).toContain("synthesis: SYNTHESIS ? 'on' : 'off'");
    expect(BENCH).toContain('synthesisCounters');
    // The call runs on `ranked` (post-ranking) and the synthesis module is imported from dist.
    expect(BENCH).toContain('dist/review/synthesize-reviews.js');
    expect(BENCH).toMatch(/synthesisCounters\.enabled/u);
  });

  it('is priced on the `synthesis` key, not on laneSet, and refuses a second varied field', () => {
    const artifact = (synthesis: string | undefined) => ({
      configuration: {
        profile: 'advisory',
        laneSet: {
          name: 'reviewer',
          lanes: [
            'security',
            'architecture',
            'performance',
            'maintainability',
            'behaviour',
            'crosscheck',
          ],
        },
        promptOrder: 'boilerplate-first',
        maxPullRequests: 50,
        ...(synthesis === undefined ? {} : { synthesis }),
      },
      coverage: {
        byPullRequest: ['https://github.com/o/r/pull/1'].map((pr) => ({ pr, covered: [0, 1] })),
      },
      byCategory: {
        rows: [{ category: 'bug', emitted: 176, truePositives: 86 }],
        totals: { attributedTruePositives: 86, reportedTruePositives: 86, agrees: true },
      },
      truePositives: 123,
      falseNegatives: 329,
      f1: 0.328,
    });
    // The banked artifact predates the field; the device adds it. That is one varied key.
    const verdict = priceDevice({
      base: artifact(undefined),
      device: artifact('on'),
      dispatch: 'cross',
      deviceKey: 'synthesis',
    });
    expect(verdict.varied).toEqual(['synthesis']);
    expect(verdict.pairing).toBe('cross-dispatch');
    // Without naming the key, the same pair is refused - a tool hard-wired to laneSet cannot price this device.
    expect(() => priceDevice({ base: artifact(undefined), device: artifact('on') })).toThrow();
  });
});
