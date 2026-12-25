/**
 * **The reading agent's per-file fold is priced from the verdict table before the device is bought.** (R-328, §374)
 *
 * The martian-field readback names an agent arm that misses the all-173 floor by 0.48 points; this file holds the
 * arithmetic that prices the candidate profile which is meant to close it, the wiring that lets the harness buy it,
 * and the record field that says which comment boundaries produced a row.
 *
 * **What is pinned here is a prediction, not a result.** The fold is read over the R-320 pre-cap verdicts with the
 * union rule the AACR fold uses; the judged pairs belong to the individual comments, so the file fold's own text has
 * not been judged yet. Every assertion below is about that $0 arithmetic and its wiring - the paid confirmation is
 * read back beside it, never assumed.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  assertFold,
  clustersOf,
  FLOORS,
  FOLD_WINDOWS,
  foldCurve,
  MATRIX_PATH,
  READING_VERSION,
  REGISTERED_WINDOW,
} from '../../../scripts/martian-agent-fold.mjs';
import { goldenCategoriesOf } from '../../../scripts/martian-pooled-price.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
const text = (path: string) => readFileSync(join(ROOT, path), 'utf8');

const RUN = () =>
  foldCurve({
    matrix: read(MATRIX_PATH),
    categories: goldenCategoriesOf(join(ROOT, 'benchmarks', 'martian', 'golden_comments')),
  });

describe('the fold curve is the agent arm folded at each line window', () => {
  it('reproduces the shipped arm at window zero and the pre-registered file fold at the end', () => {
    const record = RUN();
    expect(record.version).toBe(READING_VERSION);
    expect(record.windows).toHaveLength(FOLD_WINDOWS.length);
    expect(record.windows.map((row: { window: number | string }) => row.window)).toEqual([
      ...FOLD_WINDOWS,
    ]);
    const shipped = record.windows[0];
    // **Window 0 is the arm R-320 bought**: 247 comments, 80 true positives, all 0.3810 / Core 0.3852. The curve is
    // anchored on the committed readback so a change to the matrix cannot move the baseline silently.
    expect(shipped).toMatchObject({
      window: 0,
      comments: 247,
      truePositives: 80,
      goldens: 173,
      f1: 0.381,
      coreF1: 0.3852,
      folded: { sites: 0, concerns: 0, removed: 0 },
    });
    const folded = record.windows[record.windows.length - 1]!;
    expect(folded).toMatchObject({
      window: 'file',
      comments: 171,
      truePositives: 73,
      f1: 0.4244,
      coreF1: 0.4316,
    });
    expect(folded.folded).toEqual({ sites: 54, concerns: 130, removed: 76 });
  });

  it('prices the registered arm, its margins and its verdict against the unchanged floors', () => {
    const record = RUN();
    expect(record.floors).toEqual(FLOORS);
    expect(FLOORS).toEqual({ all: 0.3858, core: 0.3735 });
    expect(record.arm).toEqual({
      window: REGISTERED_WINDOW,
      comments: 171,
      truePositives: 73,
      f1: 0.4244,
      coreF1: 0.4316,
      deltaAll: 0.0434,
      deltaCore: 0.0464,
      marginAll: 0.0386,
      marginCore: 0.0581,
      clearsBothFloors: true,
    });
    expect(record.verdict).toContain('0.4244');
    expect(record.verdict).toContain('0.4316');
    expect(record.verdict).toContain('clearing both floors');
  });

  it('does not clear the all floor at window 0 or 1, so the curve’s gain is the fold’s and not the baseline’s', () => {
    const record = RUN();
    const ones = record.windows.find((row) => row.window === 1)!;
    expect(ones.comments).toBe(242);
    expect(ones.truePositives).toBe(80);
    expect(ones.f1).toBe(0.3855);
    // 0.3855 is below the 0.3858 floor: a one-line window is not enough, which is why the registered arm is the file
    // fold and not "whichever window first clears".
    expect(ones.f1).toBeLessThan(FLOORS.all);
    for (const row of record.windows.slice(0, 2)) expect(row.f1).toBeLessThan(FLOORS.all);
  });

  it('is deterministic and its committed record rebuilds byte for byte', () => {
    const first = JSON.stringify(RUN(), null, 2);
    const second = JSON.stringify(RUN(), null, 2);
    expect(first).toBe(second);
    expect(`${readFileSync(join(ROOT, 'benchmarks', 'martian-agent-fold.json'), 'utf8')}`).toBe(
      `${first}\n`,
    );
  });
});

describe('clustersOf merges one path’s comments in line order and nothing across paths', () => {
  const rows = [
    { path: 'b.ts', line: 30, matches: [] },
    { path: 'a.ts', line: 10, matches: [1] },
    { path: 'a.ts', line: 2, matches: [0] },
    { path: 'a.ts', line: 5, matches: [] },
    { path: 'b.ts', line: 1, matches: [] },
  ];

  it('sorts by path then line before it merges, because arrival order is not line order', () => {
    const clusters = clustersOf(rows, 'file');
    expect(clusters.map((cluster) => cluster.map((row) => `${row.path}:${row.line}`))).toEqual([
      ['a.ts:2', 'a.ts:5', 'a.ts:10'],
      ['b.ts:1', 'b.ts:30'],
    ]);
  });

  it('merges only forward gaps at most the window, and window zero merges nothing on distinct lines', () => {
    expect(clustersOf(rows, 0).flat()).toHaveLength(5);
    const three = clustersOf(rows, 3).map((cluster) => cluster.map((row) => row.line));
    expect(three).toEqual([[2, 5], [10], [1], [30]]);
  });
});

describe('assertFold refuses a record that does not rebuild from its own arithmetic', () => {
  const record = () => JSON.parse(JSON.stringify(RUN()));

  it('accepts the committed record and reports the arm it prices', () => {
    expect(assertFold(record())).toContain('fold green');
    expect(assertFold(record())).toContain('clearsBothFloors=true');
  });

  it('refuses a version, a window list, a tampered F1 and a claimed verdict the floors deny', () => {
    const wrongVersion = { ...record(), version: 'martian-agent-fold-v0' };
    expect(() => assertFold(wrongVersion)).toThrow(/unknown reading version/u);

    const shortCurve = record();
    shortCurve.windows = shortCurve.windows.slice(0, 3);
    expect(() => assertFold(shortCurve)).toThrow(/one row per window/u);

    const tampered = record();
    tampered.windows[0].f1 = 0.5;
    expect(() => assertFold(tampered)).toThrow(/F1 is not its own two counts/u);

    const overclaimed = record();
    overclaimed.windows[overclaimed.windows.length - 1].f1 = 0.3;
    overclaimed.arm.f1 = 0.3;
    expect(() => assertFold(overclaimed)).toThrow(/F1 is not its own two counts/u);

    // **A row whose counts are consistent but whose F1 misses both floors**: the record still claims the arm clears
    // them, and that claim is what the assertion refuses.
    const denied = record();
    const last = denied.windows[denied.windows.length - 1];
    const rate = (value: number) => Math.round(value * 10_000) / 10_000;
    last.truePositives = 40;
    last.coreTruePositives = 40;
    last.f1 = rate((2 * 40) / (last.comments + last.goldens));
    last.coreF1 = rate((2 * 40) / (last.coreComments + last.coreGoldens));
    denied.arm = {
      ...denied.arm,
      f1: last.f1,
      coreF1: last.coreF1,
      deltaAll: rate(last.f1 - denied.windows[0].f1),
      deltaCore: rate(last.coreF1 - denied.windows[0].coreF1),
    };
    expect(() => assertFold(denied)).toThrow(/verdict its own floors deny/u);
  });
});

describe('the fold reaches the harness, the workflow and the record', () => {
  const harness = text('.github/scripts/run-martian-harness.mjs');
  const workflow = text('.github/workflows/martian-harness.yml');
  const field = text('scripts/martian-field.mjs');

  it('reads the switch in the harness, defaults it to off and refuses a name it does not know', () => {
    expect(harness).toContain("process.env['MARTIAN_AGENT_FOLD'] ?? 'off'");
    expect(harness).toContain("if (raw === 'off' || raw === 'file') return raw;");
    expect(harness).toContain('MARTIAN_AGENT_FOLD must be');
    // **The option is spread over the published arm rather than restated**, so the fold arm and the measured arm are
    // one reviewer with one different key, and the harness cannot drift from the product's default.
    expect(harness).toContain('fold: AGENT_FOLD,');
    expect(harness).toContain('...(AGENT ? { agentFold: AGENT_FOLD } : {}),');
    expect(harness).toContain('agentCounters.foldedSites += outcome.ledger.foldedSites;');
  });

  it('declares the dispatch input defaulting to off and passes it to the scoring step', () => {
    expect(workflow).toMatch(
      /agent_fold:\n\s+description: '[^']*'\n\s+required: false\n\s+type: choice\n\s+default: 'off'\n\s+options: \['off', 'file'\]/u,
    );
    expect(workflow).toContain("MARTIAN_AGENT_FOLD: ${{ inputs.agent_fold || 'off' }}");
  });

  it('carries the fold in the readback’s configuration and checks the names it may hold', () => {
    expect(field).toContain("fold === 'off' || fold === 'file' ? { agentFold: fold } : {}");
    expect(field).toContain('...agentFold,');
    expect(field.replace(/\s+/gu, ' ')).toContain(
      "engine.agentFold !== undefined && engine.agentFold !== 'off' && engine.agentFold !== 'file'",
    );
  });
});
