/** Types for `scripts/martian-agent-title-repeat.mjs` (the §423 independent repeat of the title draw). */

export type TitleRepeatCheck = {
  name: string;
  ok: boolean;
  expected: unknown;
  actual: unknown;
};

export type TitleRepeatReading = {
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

export type TitleRepeatFieldRow = {
  candidates: number;
  tp: number;
  fp: number;
  fn: number;
  precision: number;
  recall: number;
  f1: number;
};

export type TitleRepeatFirstDraw = {
  run: { id: string; artifact: string };
  verdict: string;
  f1: number;
  coreF1: number;
};

export type TitleRepeatRecord = {
  version: string;
  section: number;
  key: string;
  run: { id: string; artifact: string };
  firstDraw: TitleRepeatFirstDraw;
  budget: number;
  floors: { all: number; core: number };
  rule: string;
  defaultMove: { moved: boolean; changes: string[] };
  source: {
    corpus: string;
    matrix: string;
    harness: string;
    field: string;
    firstDraw: string;
    pullRequests: number;
    goldens: number;
    coreGoldens: number;
  };
  configuration: Record<string, unknown>;
  checks: TitleRepeatCheck[];
  reading: TitleRepeatReading;
  clears: { all: boolean; core: boolean; both: boolean };
  fieldRow: TitleRepeatFieldRow | null;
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

export const TITLE_REPEAT_VERSION: string;
export const TITLE_REPEAT_PINS: {
  section: number;
  key: string;
  run: string;
  artifact: string;
  firstRun: string;
  firstArtifact: string;
  corpus: string;
  firstDraw: string;
  matrix: string;
  harness: string;
  field: string;
  budget: number;
  pullRequests: number;
  goldens: number;
  coreGoldens: number;
};
export const TITLE_REPEAT_DECISIONS: { cleared: string; missed: string };
export const DEFAULT_MOVE: { cleared: ReadonlyArray<string>; missed: ReadonlyArray<string> };

export function titleRepeatOf(input: {
  matrix: unknown;
  harness: unknown;
  field: unknown;
  first: unknown;
  categories: Record<string, ReadonlyArray<unknown>>;
  pin?: typeof TITLE_REPEAT_PINS;
}): TitleRepeatRecord;
export function assertTitleRepeat(
  record: TitleRepeatRecord,
  pin?: typeof TITLE_REPEAT_PINS,
): string;
export function renderTitleRepeat(record: TitleRepeatRecord): string;
