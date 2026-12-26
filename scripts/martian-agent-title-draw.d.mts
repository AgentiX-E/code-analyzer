/** Types for `scripts/martian-agent-title-draw.mjs` (the §421 paid title draw read against its pre-registered rule). */

export type TitleDrawCheck = {
  name: string;
  ok: boolean;
  expected: unknown;
  actual: unknown;
};

export type TitleDrawReading = {
  comments: number;
  truePositives: number;
  goldens: number;
  precision: number;
  recall: number;
  f1: number;
  coreTruePositives: number;
  coreGoldens: number;
  corePrecision: number;
  coreRecall: number;
  coreF1: number;
};

export type TitleDrawFieldRow = {
  candidates: number;
  tp: number;
  fp: number;
  fn: number;
  precision: number;
  recall: number;
  f1: number;
};

export type TitleDrawRecord = {
  version: string;
  section: number;
  key: string;
  run: { id: string; artifact: string };
  budget: number;
  floors: { all: number; core: number };
  rule: string;
  source: {
    corpus: string;
    matrix: string;
    harness: string;
    field: string;
    pullRequests: number;
    goldens: number;
    coreGoldens: number;
  };
  configuration: Record<string, unknown>;
  checks: TitleDrawCheck[];
  reading: TitleDrawReading;
  clears: { all: boolean; core: boolean; both: boolean };
  fieldRow: TitleDrawFieldRow | null;
  counters: {
    modelCalls: number | null;
    toolCalls: number | null;
    draftsFiled: number | null;
    foldedSites: number | null;
    checkouts: number | null;
  };
  verdict: string;
  next: string;
};

export const TITLE_DRAW_VERSION: string;
export const TITLE_DRAW_PINS: {
  section: number;
  key: string;
  run: string;
  artifact: string;
  corpus: string;
  matrix: string;
  harness: string;
  field: string;
  budget: number;
  pullRequests: number;
  goldens: number;
  coreGoldens: number;
};
export const TITLE_DRAW_DECISIONS: { cleared: string; missed: string };
export const EXPECTED_CONFIGURATION: Readonly<Record<string, unknown>>;

export function readTitleRun(input: {
  matrix: unknown;
  harness: unknown;
  field: unknown;
  categories: Record<string, ReadonlyArray<unknown>>;
  pin?: typeof TITLE_DRAW_PINS;
}): {
  reading: TitleDrawReading;
  checks: TitleDrawCheck[];
  clears: { all: boolean; core: boolean; both: boolean };
  fieldRow: TitleDrawFieldRow | null;
  counters: {
    modelCalls: number | null;
    toolCalls: number | null;
    draftsFiled: number | null;
    foldedSites: number | null;
    checkouts: number | null;
  };
};
export function titleDrawOf(input: {
  matrix: unknown;
  harness: unknown;
  field: unknown;
  categories: Record<string, ReadonlyArray<unknown>>;
  pin?: typeof TITLE_DRAW_PINS;
}): TitleDrawRecord;
export function assertTitleDraw(record: TitleDrawRecord, pin?: typeof TITLE_DRAW_PINS): string;
export function renderTitleDraw(record: TitleDrawRecord): string;
