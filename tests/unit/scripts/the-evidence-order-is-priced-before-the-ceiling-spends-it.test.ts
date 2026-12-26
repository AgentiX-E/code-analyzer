/**
 * **The evidence-ordered ceiling is priced before it spends a slot.** (R-350, §416)
 *
 * The budget-7 folded reading agent drops whatever its arrival order puts past seven comments per pull request; this
 * file holds the arithmetic that prices re-spending those slots on a named evidence order over the committed
 * pre-cap pools, the rule that decides whether that price buys a fresh pair, and the verdict that rule yields.
 *
 * **What is pinned here is a prediction, not a result.** A re-ordered slice is a new set of comments reaching the
 * judge, and the judged pairs belong to the individual comments; every assertion below is about the $0 curve over the
 * committed verdict table and its rule, never about an arm that has not been bought.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  assertOrder,
  CAP_BUDGET,
  DRAWS,
  FLOORS,
  orderCurve,
  ORDERS,
  READING_VERSION,
} from '../../../scripts/martian-agent-order.mjs';
import { goldenCategoriesOf } from '../../../scripts/martian-pooled-price.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
const categories = () => goldenCategoriesOf(join(ROOT, 'benchmarks', 'martian', 'golden_comments'));
const matrices = () => Object.fromEntries(DRAWS.map((draw) => [draw.key, read(draw.matrix)]));
const RUN = () => orderCurve({ matrices: matrices(), categories: categories() });

type Row = {
  emitted?: boolean;
  matches?: number[];
  severityRank?: number;
  score?: number;
  arrival?: number;
  evidence?: { proposesChange?: boolean; hedged?: boolean; grounded?: boolean };
};
type Matrix = { prs: Record<string, { tools: { 'agentix-e': { rows: Row[] } } }> };

describe('the evidence ceiling is priced over the committed folded draws', () => {
  it('is deterministic and its committed record rebuilds byte for byte', () => {
    const first = JSON.stringify(RUN(), null, 2);
    expect(JSON.stringify(RUN(), null, 2)).toBe(first);
    expect(readFileSync(join(ROOT, 'benchmarks', 'martian-agent-order.json'), 'utf8')).toBe(
      `${first}\n`,
    );
  });

  it('anchors the shipped slice of every draw on its committed counts', () => {
    const record = RUN();
    expect(record.version).toBe(READING_VERSION);
    expect(record.floors).toEqual(FLOORS);
    expect(record.budget).toBe(CAP_BUDGET);
    expect(record.draws.map((draw) => draw.key)).toEqual(DRAWS.map((draw) => draw.key));
    const shipped = Object.fromEntries(
      record.draws.map((draw) => [
        draw.key,
        {
          budget: draw.budget,
          emitted: draw.emitted,
          tp: draw.orders['shipped']!.truePositives,
          f1: draw.orders['shipped']!.f1,
          coreTp: draw.orders['shipped']!.coreTruePositives,
          coreF1: draw.orders['shipped']!.coreF1,
        },
      ]),
    );
    expect(shipped['R-328']).toEqual({
      budget: 12,
      emitted: 175,
      tp: 72,
      f1: 0.4138,
      coreTp: 70,
      coreF1: 0.4204,
    });
    expect(shipped['R-329']).toEqual({
      budget: 12,
      emitted: 190,
      tp: 68,
      f1: 0.3747,
      coreTp: 64,
      coreF1: 0.3678,
    });
    expect(shipped['R-336']).toEqual({
      budget: 7,
      emitted: 160,
      tp: 63,
      f1: 0.3784,
      coreTp: 62,
      coreF1: 0.3899,
    });
    expect(shipped['R-337']).toEqual({
      budget: 7,
      emitted: 165,
      tp: 62,
      f1: 0.3669,
      coreTp: 59,
      coreF1: 0.3653,
    });
    expect(shipped['R-348']).toEqual({
      budget: 7,
      emitted: 174,
      tp: 62,
      f1: 0.3573,
      coreTp: 59,
      coreF1: 0.3554,
    });
  });

  it('keeps the denominator of every draw: a re-order spends the same slots and only changes which rows', () => {
    const record = RUN();
    for (const draw of record.draws) {
      for (const order of ORDERS) {
        expect(draw.orders[order.key]?.comments).toBe(draw.emitted);
        expect(draw.orders[order.key]?.coreComments).toBe(draw.emitted);
        expect(draw.swaps[order.key]).toBeGreaterThanOrEqual(0);
        expect(draw.swaps[order.key]).toBeLessThanOrEqual(draw.emitted);
      }
      expect(draw.swaps['shipped']).toBe(0);
    }
    // The cap binds on the three budget-7 draws (14, 12 and 14 rows dropped over 4, 5 and 5 pull requests) and on a
    // single pull request in each budget-12 draw.
    expect(record.draws.map((draw) => draw.overBudget)).toEqual([1, 1, 14, 12, 14]);
    expect(record.draws.map((draw) => draw.prsOverBudget)).toEqual([1, 1, 4, 5, 5]);
  });

  it('prices both orders on the cap-binding mean and closes them on its own pre-registered rule', () => {
    const record = RUN();
    expect(record.shipped).toEqual({
      meanAll: 0.3675,
      meanCore: 0.3702,
      spreadAll: 0.0211,
      spreadCore: 0.0345,
    });
    expect(record.priced).toMatchObject([
      {
        key: 'proposal-first',
        meanAll: 0.3792,
        meanCore: 0.3824,
        deltaAll: 0.0117,
        deltaCore: 0.0122,
        swaps: 17,
        neverLower: true,
        clearsBothFloors: false,
        beatsSpread: false,
        opens: false,
      },
      {
        key: 'proposal-weighted',
        meanAll: 0.3812,
        meanCore: 0.3845,
        deltaAll: 0.0137,
        deltaCore: 0.0143,
        swaps: 15,
        neverLower: true,
        clearsBothFloors: false,
        beatsSpread: false,
        opens: false,
      },
    ]);
    // The Core mean clears its floor, the all-173 mean misses its own, and the gain is smaller than the draw spread:
    // either clause alone refuses the purchase, and the rule requires both.
    const best = record.priced[1]!;
    expect(best.meanCore).toBeGreaterThanOrEqual(FLOORS.core);
    expect(best.meanAll).toBeLessThan(FLOORS.all);
    expect(best.deltaAll).toBeLessThan(record.shipped.spreadAll);
    expect(best.deltaCore).toBeLessThan(record.shipped.spreadCore);
    expect(record.best).toEqual({
      key: 'proposal-weighted',
      meanAll: 0.3812,
      meanCore: 0.3845,
      deltaAll: 0.0137,
    });
    expect(record.verdict.startsWith('evidence-order-closed')).toBe(true);
    expect(record.verdict).toContain('0.3812');
    expect(record.verdict).toContain('0.3845');
  });
});

describe('the two evidence keys order rows by what the harness recorded', () => {
  const first = ORDERS[0]!;
  const weighted = ORDERS[1]!;
  const row = (over: Partial<Row>): Row => ({
    emitted: true,
    matches: [],
    severityRank: 2,
    score: 0.4,
    arrival: 0,
    evidence: { proposesChange: false, hedged: false, grounded: true },
    ...over,
  });

  it('proposal-first puts a proposed change ahead of a higher-severity remark and breaks ties by arrival', () => {
    const proposed = row({ severityRank: 1, arrival: 9, evidence: { proposesChange: true } });
    const severe = row({ severityRank: 4, arrival: 0 });
    expect(first.outranks(proposed, severe)).toBeLessThan(0);
    expect(first.outranks(severe, proposed)).toBeGreaterThan(0);
    const earlier = row({ arrival: 0 });
    const later = row({ arrival: 1 });
    expect(first.outranks(earlier, later)).toBeLessThan(0);
  });

  it('proposal-weighted ranks severity plus proposal minus hedge, and a hedged proposal below an unhedged one', () => {
    // critical + proposal = 5 beats high + proposal = 4
    const criticalProposed = row({
      severityRank: 4,
      arrival: 5,
      evidence: { proposesChange: true, hedged: false },
    });
    const highProposed = row({
      severityRank: 3,
      arrival: 0,
      evidence: { proposesChange: true, hedged: false },
    });
    expect(weighted.outranks(criticalProposed, highProposed)).toBeLessThan(0);
    // high + proposal - hedge = 3 ties high without a proposal = 3, and the tie goes to arrival
    const hedgedHigh = row({
      severityRank: 3,
      arrival: 0,
      evidence: { proposesChange: true, hedged: true },
    });
    const plainHigh = row({
      severityRank: 3,
      arrival: 1,
      evidence: { proposesChange: false, hedged: false },
    });
    expect(weighted.outranks(hedgedHigh, plainHigh)).toBeLessThan(0);
    expect(weighted.outranks(row({ severityRank: 4 }), row({ severityRank: 3 }))).toBeLessThan(0);
  });
});

describe('orderCurve re-spends the slots of one pull request on its own rows', () => {
  const fixture = (): Matrix => {
    const rows = (list: Row[]) => ({ tools: { 'agentix-e': { rows: list } } });
    const base: Matrix = {
      prs: {
        u1: rows([
          {
            arrival: 0,
            severityRank: 4,
            score: 0.5,
            emitted: true,
            matches: [],
            evidence: { proposesChange: false, hedged: false, grounded: true },
          },
          {
            arrival: 1,
            severityRank: 2,
            score: 0.2,
            emitted: true,
            matches: [],
            evidence: { proposesChange: false, hedged: false, grounded: true },
          },
          {
            arrival: 2,
            severityRank: 3,
            score: 0.4,
            emitted: false,
            matches: [0],
            evidence: { proposesChange: true, hedged: false, grounded: true },
          },
        ]),
        u2: rows([
          {
            arrival: 0,
            severityRank: 3,
            score: 0.3,
            emitted: true,
            matches: [0],
            evidence: { proposesChange: false, hedged: false, grounded: true },
          },
          {
            arrival: 1,
            severityRank: 1,
            score: 0.1,
            emitted: true,
            matches: [],
            evidence: { proposesChange: false, hedged: false, grounded: true },
          },
        ]),
      },
    };
    return base;
  };
  const fixtureCategories = { u1: ['bug', 'bug'], u2: ['bug', 'style'] };
  const allMatrices = () => Object.fromEntries(DRAWS.map((draw) => [draw.key, fixture()]));

  it("keeps each pull request's emitted count, counts the swap and scores the goldens the new slice matches", () => {
    const record = orderCurve({ matrices: allMatrices(), categories: fixtureCategories });
    const draw = record.draws[0]!;
    expect(draw.emitted).toBe(4);
    expect(draw.orders['shipped']).toMatchObject({
      comments: 4,
      truePositives: 1,
      goldens: 4,
      f1: 0.25,
      coreTruePositives: 1,
      coreGoldens: 3,
      coreF1: 0.2857,
    });
    // u1's third row carries a proposal and matches golden 0; re-ordering spends its slot and gains one golden.
    expect(draw.orders['proposal-first']).toMatchObject({
      comments: 4,
      truePositives: 2,
      goldens: 4,
      f1: 0.5,
      coreTruePositives: 2,
      coreGoldens: 3,
      coreF1: 0.5714,
    });
    expect(draw.swaps['proposal-first']).toBe(1);
  });

  it('refuses a draw it was not given or a draw that holds no pull request', () => {
    const missing = allMatrices();
    delete (missing as Record<string, unknown>)['R-348'];
    expect(() => orderCurve({ matrices: missing, categories: fixtureCategories })).toThrow(
      /no matrix was supplied for draw R-348/,
    );
    const empty = allMatrices();
    empty['R-336'] = { prs: {} };
    expect(() => orderCurve({ matrices: empty, categories: fixtureCategories })).toThrow(
      /holds no pull requests/,
    );
    const uncategorised = allMatrices();
    expect(() =>
      orderCurve({ matrices: uncategorised, categories: { u1: ['bug', 'bug'] } }),
    ).toThrow(/golden corpus does not hold/);
  });
});

describe('assertOrder refuses a record that does not rebuild from its own arithmetic', () => {
  const record = () => JSON.parse(JSON.stringify(RUN()));

  it('accepts the committed record and names the cap-binding mean it read', () => {
    const message = assertOrder(record());
    expect(message).toContain('order green');
    expect(message).toContain('3 at budget 7');
    expect(message).toContain('opens=false');
  });

  it('refuses a rate that is not its own two counts, a tampered mean and a verdict its table denies', () => {
    const wrongRate = record();
    wrongRate.draws[0].orders.shipped.f1 += 0.0001;
    expect(() => assertOrder(wrongRate)).toThrow(/F1 is not its own two counts/);

    const wrongMean = record();
    wrongMean.shipped.meanAll += 0.0001;
    expect(() => assertOrder(wrongMean)).toThrow(/mean and spread/);

    const wrongVerdict = record();
    wrongVerdict.verdict = 'evidence-order-open: made up';
    expect(() => assertOrder(wrongVerdict)).toThrow(/verdict claims an opening/);

    const wrongOpen = record();
    wrongOpen.priced[0].opens = true;
    expect(() => assertOrder(wrongOpen)).toThrow(/open claim is not its own two clauses/);

    const wrongDraw = record();
    wrongDraw.draws[2].budget = 12;
    expect(() => assertOrder(wrongDraw)).toThrow(/budget its matrix was not taken at/);

    const unknown = record();
    unknown.version = 'martian-agent-order-v0';
    expect(() => assertOrder(unknown)).toThrow(/unknown reading version/);
  });
});
