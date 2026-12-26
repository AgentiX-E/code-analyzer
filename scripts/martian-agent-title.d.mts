// Type declarations for `martian-agent-title.mjs` (§420): the pull request title's evidence priced at $0.

export interface TitleDrawSource {
  key: string;
  run: string;
  matrix: string;
  rows: number;
}

export interface TitleBaselineRead {
  key: string;
  comments: number;
  truePositives: number;
  f1: number;
  coreTruePositives: number;
  coreF1: number;
}

export interface TitleBaseline {
  reads: TitleBaselineRead[];
  meanAll: number;
  meanCore: number;
  spreadAll: number;
  spreadCore: number;
}

export interface TitleNeeded {
  all: number;
  core: number;
  credits: number;
}

export interface TitleCeilings {
  all: number;
  core: number;
}

export interface TitleDraw {
  key: string;
  comments: number;
  truePositives: number;
  f1: number;
  coreTruePositives: number;
  coreF1: number;
  missed: number;
  titleAnchored: number;
  titleOnly: number;
  coreTitleOnly: number;
  needed: TitleNeeded;
  ceilings: TitleCeilings;
  opens: boolean;
}

export interface TitleRecord {
  version: string;
  source: {
    corpus: string;
    changed: string;
    pullRequests: number;
    goldens: number;
    coreGoldens: number;
    draws: TitleDrawSource[];
  };
  floors: { all: number; core: number };
  budget: number;
  rule: string;
  baseline: TitleBaseline;
  draws: TitleDraw[];
  verdict: string;
}

export const TITLE_VERSION: string;
export const TITLE_DRAWS: ReadonlyArray<{
  key: string;
  run: string;
  matrix: string;
  budget: number;
}>;
export const CHANGED_PATH: string;
export const TITLE_STOPWORDS: ReadonlyArray<string>;
export const TITLE_DECISIONS: { readonly closed: string; readonly open: string };
export const BASELINE_PINS: Record<
  string,
  { comments: number; truePositives: number; f1: number; coreTruePositives: number; coreF1: number }
>;

export function titleWordsOf(title: string): string[];
export function namesWord(text: string, word: string): boolean;
export function goldenTextOf(directory: string): Record<string, { title: string; notes: string[] }>;
export function changedNamesOf(changed: unknown): Record<string, Set<string>>;
export function titleCurve(input: {
  matrices: Record<string, unknown>;
  categories: Record<string, string[]>;
  golden: Record<string, { title: string; notes: string[] }>;
  changed: unknown;
}): TitleRecord;
export function assertTitle(record: TitleRecord): string;
export function renderTitle(reading: TitleRecord): string;
