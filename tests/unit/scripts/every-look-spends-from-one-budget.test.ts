// **Three looks spend one budget, and the artifact says so.**
//
// §273's dispatch was read at `0.05` and refused at `p 0.0703`; §274's was read at `0.05` and refused at `p 0.1250`. A third
// dispatch at `0.05` would be the third test of one rule against one corpus, and under a device that does nothing the chance
// that at least one of three clears `0.05` is `1 - 0.95^3 = 0.1426`. **That number is not a detail of this round's
// arithmetic - it is the difference between confirming a rule and shopping for a passing day.**
//
// So the ceiling is a function of the artifact rather than a promise about the round that produced it:
//
// - `family.familyWise` is what one pre-registered test may spend, and it is the rule's `signTestCeiling`;
// - `family.alpha` is that divided by `family.draws`, the number of dispatches the reading names;
// - every look is listed with its own `p` and whether it cleared **at the family's ceiling**, so the sequence is auditable;
// - the assertion refuses a ceiling that its own alpha and look count do not multiply to, a look that is filed against some
//   other ceiling, and a `confirmedOn` filled by a look that did not clear.
//
// **The correction costs this device nothing it had already won.** Both refusals are refusals at a third of `0.05` as well,
// which is the first thing below: a correction that overturned a published verdict would have been a different round.

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { assertGroundedConfirm } from '../../../scripts/aacr-grounded-confirm.mjs';
import { confirmGroundedLane } from '../../../scripts/aacr-grounded-lane.mjs';

import type { ConfirmReading } from '../../../scripts/aacr-grounded-confirm.d.mts';

/**
 * **A dispatch with a stated number of improving rows and regressing ones.**
 *
 * Both kinds carry one golden and two comments, so the shipped cut keeps both and the scoped device keeps one:
 *
 * | kind     | the comment it removes      | before            | after             | row   |
 * | -------- | --------------------------- | ----------------- | ----------------- | ----- |
 * | improving| ungrounded, no credit       | `P .5 R 1 F1 .667`| `P 1 R 1 F1 1`    | better|
 * | regressing| ungrounded, **credited**    | `P .5 R 1 F1 .667`| `P 0 R 0 F1 0`    | worse |
 *
 * The row metric is F1 (`rowsMoved`), which is why a removal that loses the only credited comment is a regression even
 * though it raises precision on that row from `.5` to `0` - it does not, and the table is the arithmetic.
 */
function dispatch(better: number, worse: number, tag: string): any {
  const rankedFindings: any[] = [];
  const byPullRequest: any[] = [];
  const push = (
    pr: string,
    at: number,
    kind: { grounded: boolean; credited: boolean; line: number },
  ): void => {
    rankedFindings.push({
      pr,
      path: 'src/a.ts',
      startLine: kind.line,
      endLine: kind.line,
      severity: kind.credited ? 'high' : 'low',
      category: 'bug',
      lane: 'design',
      score: kind.credited ? 0.9 : 0.1,
      actionable: kind.credited,
      features: {
        grounded: kind.grounded,
        quotesDiff: kind.grounded,
        namesSymbol: kind.grounded,
        proposesChange: kind.grounded,
        hedged: false,
        agreement: 1,
        severity: kind.credited ? 'high' : 'low',
        lane: 'design',
      },
      why: kind.grounded ? [] : ['no quoted code from the added lines'],
      which: 'agentix-e',
      text: `${kind.grounded ? 'grounded' : 'ungrounded'} remark on row ${String(at)}`,
      matchedGoldens: kind.credited ? [0] : [],
    });
  };
  for (let at = 0; at < better + worse; at += 1) {
    const improving = at < better;
    const pr = `https://github.com/synthetic/repo/pull/${tag}${String(at)}`;
    // **The credited comment is the one the device disagrees with**: on an improving row it is the grounded one - so the
    // cut keeps it and the row gains - and on a regressing row it is the ungrounded one, so the cut takes the only comment
    // that answered the golden and the row loses the golden it had.
    push(pr, at, { grounded: improving, credited: true, line: 1 });
    push(pr, at, { grounded: !improving, credited: false, line: 99 });
    byPullRequest.push({
      pr,
      goldens: 1,
      covered: [0],
      emitted: 2,
      shippedEmitted: 2,
    });
  }
  return {
    provenance: {
      runId: `synthetic-${tag}`,
      startedAt: '2026-12-13T00:00:00Z',
      finishedAt: '2026-12-13T01:00:00Z',
    },
    coverage: {
      protocol: 'synthetic-family-v1',
      byPullRequest,
      coveredTotal: better + worse,
    },
    pullRequestArm: { budgetPerPullRequest: 40 },
    rankedFindings,
    corpusVersion: 'synthetic-family-v1',
  };
}

const committed = (): ConfirmReading =>
  JSON.parse(readFileSync('benchmarks/aacr-grounded-confirm.json', 'utf8')) as ConfirmReading;

describe('every look spends from one budget', () => {
  it('states a ceiling its own look count multiplies back to the budget', () => {
    const reading = committed();
    // **The one identity a round cannot talk its way around**, and it needs no knowledge of what any round promised.
    expect(reading.family.draws).toBe(reading.records.length);
    expect(reading.family.alpha * reading.family.draws).toBeCloseTo(reading.family.familyWise, 12);
    expect(reading.family.alpha).toBeCloseTo(reading.family.familyWise / reading.family.draws, 12);
    // And the ceiling is a third of the rule's when three dispatches are on file, a half when two are.
    expect(reading.family.alpha).toBeCloseTo(0.05 / reading.family.draws, 12);
  });

  it('lists every look with the p its own record states', () => {
    const reading = committed();
    expect(reading.family.looks).toHaveLength(reading.records.length);
    for (const [at, look] of reading.family.looks.entries()) {
      const record = reading.records[at]!;
      expect(look.runId).toBe(record.runId);
      expect(look.rows).toBe(record.rows);
      expect(look.p).toBe(record.perRow.p);
      expect(look.clears).toBe(look.p <= reading.family.alpha);
    }
  });

  it('overturns neither refusal the device has already published, and does not need to', () => {
    const reading = committed();
    // **The correction's own honesty test.** §273 refused at `0.0703` and §274 at `0.1250`; both are above `0.05` and above
    // `0.05 / draws`, so the arithmetic changed the ceiling and not a verdict. **The confirmation is a third dispatch and not
    // a re-reading of the two**: a family that passed by re-judging the rows it had already refused would be the search for a
    // passing day that the divisor exists to stop, so the field is filled by a look the refusals never cover.
    const [first, second, third] = reading.family.looks;
    expect(first?.verdict).toBe(false);
    expect(first?.p).toBeGreaterThan(0.05);
    expect(second?.verdict).toBe(false);
    expect(second?.p).toBeGreaterThan(0.05);
    expect(third?.clears).toBe(true);
    expect(third?.p).toBeLessThanOrEqual(0.05);
    expect(reading.confirmedOn).toBe(third?.runId);
  });

  it('prices three looks at the probability three looks actually cost', () => {
    // **Why the divisor exists.** Not a convention: the family-wise error rate of `n` independent tests at `0.05` is
    // `1 - 0.95^n`, and at three looks that is `0.1426` - fourteen times the budget the field accepts for a claim.
    const familyWise = (draws: number): number => 1 - 0.95 ** draws;
    expect(familyWise(1)).toBeCloseTo(0.05, 3);
    expect(familyWise(2)).toBeCloseTo(0.0975, 4);
    expect(familyWise(3)).toBeCloseTo(0.1426, 4);
    // And the divider is what brings it back under the budget: `1 - (1 - 0.05/3)^3 = 0.0492`.
    expect(1 - (1 - 0.05 / 3) ** 3).toBeCloseTo(0.0492, 4);
  });

  it('refuses a third look that would have passed on the first look’s ceiling', () => {
    // **Ten improving rows against two regressing ones is `p 0.0386`**, which clears `0.05` and does not clear `0.05/3`.
    const reading = confirmGroundedLane({
      records: [dispatch(6, 1, 'a'), dispatch(6, 1, 'b'), dispatch(10, 2, 'c')],
    });
    expect(reading.records[2]!.perRow.p).toBeCloseTo(0.0386, 4);
    expect(reading.records[2]!.perRow.p).toBeLessThan(0.05);
    expect(reading.records[2]!.perRow.p).toBeGreaterThan(0.05 / 3);
    expect(reading.holds).toBe(false);
    expect(reading.confirmedOn).toBeNull();
    expect(reading.because).toContain('the rows it moves are not the coin it is compared to');
    expect(() => assertGroundedConfirm(reading)).not.toThrow();
  });

  it('fills `confirmedOn` for a third look that clears the third of the budget it was judged at', () => {
    // **Twelve improving rows against one regressing one is `p 0.0034`**, which clears `0.0167` - so the correction is a
    // ceiling and not a veto, and a device with a real effect still ships on the third look.
    const reading = confirmGroundedLane({
      records: [dispatch(6, 1, 'a'), dispatch(6, 1, 'b'), dispatch(12, 1, 'c')],
    });
    expect(reading.family.draws).toBe(3);
    expect(reading.family.alpha).toBeCloseTo(1 / 60, 12);
    expect(reading.holds).toBe(true);
    expect(reading.confirmedOn).toBe('synthetic-c');
    expect(() => assertGroundedConfirm(reading)).not.toThrow();
  });

  it('refuses a ceiling that is not the budget divided by the looks', () => {
    const reading = confirmGroundedLane({
      records: [dispatch(6, 1, 'a'), dispatch(12, 1, 'b')],
    });
    const doctored: ConfirmReading = JSON.parse(JSON.stringify(reading));
    (doctored.family as { alpha: number }).alpha = 0.05;
    expect(() => assertGroundedConfirm(doctored)).toThrow(/multiply to/u);
    // The condition reads the family's ceiling, so a ceiling moved without moving the condition is a second refusal.
    const split: ConfirmReading = JSON.parse(JSON.stringify(reading));
    (split.family as { draws: number }).draws = 3;
    expect(() => assertGroundedConfirm(split)).toThrow(/looks against/u);
  });

  it('refuses a look that is filed against some other ceiling', () => {
    const reading = confirmGroundedLane({
      records: [dispatch(6, 1, 'a'), dispatch(10, 2, 'b')],
    });
    expect(reading.holds).toBe(false);
    const doctored: ConfirmReading = JSON.parse(JSON.stringify(reading));
    // **The manoeuvre this field exists to catch**: the look did not clear, so the record says it did.
    (doctored.family.looks[1] as { clears: boolean }).clears = true;
    expect(() => assertGroundedConfirm(doctored)).toThrow(/ceiling that is not the family/u);
  });

  it('refuses a verdict that no look of the family closed', () => {
    const reading = confirmGroundedLane({
      records: [dispatch(6, 1, 'a'), dispatch(10, 2, 'b')],
    });
    expect(reading.confirmedOn).toBeNull();
    // **The field is guarded twice, and the second guard is the one a hand edit meets.** `confirmedOn` must equal
    // `holds ? runId : null`, so moving the field alone is caught before anything else; moving the family's `closedAt` to
    // the look that did not clear is caught here, and a look whose verdict was moved is caught by its own conditions.
    const field: ConfirmReading = JSON.parse(JSON.stringify(reading));
    (field as { confirmedOn: string | null }).confirmedOn = field.runId;
    expect(() => assertGroundedConfirm(field)).toThrow(/filed as/u);
    const closing: ConfirmReading = JSON.parse(JSON.stringify(reading));
    (closing.family as { closedAt: number | null }).closedAt = 1;
    expect(() => assertGroundedConfirm(closing)).toThrow(/closes at a look/u);
    const look: ConfirmReading = JSON.parse(JSON.stringify(reading));
    (look.family.looks[1] as { verdict: boolean }).verdict = true;
    expect(() => assertGroundedConfirm(look)).toThrow(/verdict its own conditions deny/u);
  });

  it('refuses a look whose counts are not its own record’s', () => {
    const reading = confirmGroundedLane({
      records: [dispatch(6, 1, 'a'), dispatch(6, 1, 'b')],
    });
    const doctored: ConfirmReading = JSON.parse(JSON.stringify(reading));
    (doctored.family.looks[0] as { p: number }).p = 0.000_1;
    expect(() => assertGroundedConfirm(doctored)).toThrow(/its own counts deny/u);
  });
});
