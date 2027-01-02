// @code-analyzer — assembling and rendering the judge record
//
// **The record is the evidence; the harness is only the thing that fills it.** Everything that decides a number —
// summing per-repository parts, dividing, rounding, comparing against the plan's gates and serialising — lives here
// as pure functions, so a unit test can drive every branch with synthetic parts and an end-to-end test can compare
// the real record byte for byte. No clock, no environment and no insertion order reaches the output.

import { ratio, round, type ScoredDimension } from './learn-judge-rubric.js';

/** The version string the committed record carries. */
export const JUDGE_RECORD_VERSION = 'learn-judge-run-v1';

/** The four reading personas, in the order every table prints them. */
export const PERSONAS = ['junior', 'lead', 'pm', 'agent'] as const;

/** One persona id. */
export type JudgePersona = (typeof PERSONAS)[number];

/** What the record states about how each figure was measured. */
export const JUDGE_DEFINITIONS: Readonly<Record<string, string>> = {
  'citation-recall@3':
    'share of the 100 golden citation questions whose gold file is among the top 3 results and whose gold line lies inside a returned node span on that file',
  'file-recall@3':
    'share of the 100 golden citation questions whose gold file is among the top 3 results, regardless of line',
  'line-recall@3':
    'share of the 100 golden citation questions where a top 3 result starts on the gold line',
  'quiz-coverage':
    'share of the 8 canonical quiz questions whose evidence file is cited by at least one persona tour of that repository',
  'judge-mean':
    'mean of the six-dimension deterministic judge over the template answer of every tour step, across all four personas; each dimension scores 1 + 4 * passed / 5 over five mechanical checks',
  'judge-repeat-range':
    'difference between the highest and lowest judge mean over three repeats of the same deterministic judge',
  faithfulness:
    "share of citations written in the judged answers that resolve to a file:line fact in the answer's own fact pack",
  'persona-win-rate':
    'share of 60 blinded step pairs (3 repositories x 4 personas x 5 positions) where the persona step scores higher on the persona-fit rubric than the generic (junior) step; a tie is not a win',
};

/** One golden citation question as the harness measured it. */
export interface RetrievalQuestionRecord {
  readonly id: string;
  readonly fileAt1: boolean;
  readonly fileAt3: boolean;
  readonly spanAt3: boolean;
  readonly lineAt3: boolean;
  readonly top3: readonly string[];
}

/** Retrieval over one repository's citation questions. */
export interface RepoRetrievalRecord {
  readonly total: number;
  readonly fileAt1: number;
  readonly fileAt3: number;
  readonly spanAt3: number;
  readonly lineAt3: number;
  readonly questions: readonly RetrievalQuestionRecord[];
}

/** Shape and determinism of one persona tour. */
export interface TourShapeRecord {
  readonly steps: number;
  readonly facts: number;
  readonly quizzes: number;
  readonly shape: boolean;
  readonly deterministic: boolean;
}

/** One canonical quiz question and whether each persona's tour cites its evidence file. */
export interface QuizItemRecord {
  readonly id: string;
  readonly byPersona: Readonly<Record<JudgePersona, boolean>>;
  readonly fileCited: boolean;
  readonly lineCited: boolean;
}

/** Judge scores and failed checks over one repository's steps. */
export interface RepoJudgeRecord {
  readonly stepsJudged: number;
  readonly dimensionSums: Readonly<Record<ScoredDimension | 'overall', number>>;
  readonly repeatRange: number;
  readonly checksPassed: number;
  readonly checksTotal: number;
  readonly failures: readonly { readonly step: string; readonly check: string }[];
}

/** Pair tallies for one persona. */
export interface PersonaPairTally {
  readonly wins: number;
  readonly losses: number;
  readonly ties: number;
}

/** Persona pair tallies over one repository. */
export interface RepoPersonaRecord {
  readonly pairs: number;
  readonly wins: number;
  readonly losses: number;
  readonly ties: number;
  readonly identical: number;
  readonly byPersona: Readonly<Record<JudgePersona, PersonaPairTally>>;
}

/** Everything the harness measured for one pinned repository. */
export interface RepoPart {
  readonly id: string;
  readonly commit: string;
  readonly nodes: number;
  readonly retrieval: RepoRetrievalRecord;
  readonly tours: Readonly<Record<JudgePersona, TourShapeRecord>>;
  readonly quiz: {
    readonly total: number;
    readonly covered: number;
    readonly items: readonly QuizItemRecord[];
  };
  readonly judge: RepoJudgeRecord;
  readonly faithfulness: { readonly citations: number; readonly resolved: number };
  readonly persona: RepoPersonaRecord;
}

/** The corpus identity the record was measured on. */
export interface CorpusBlock {
  readonly path: string;
  readonly snapshot: 'live';
  readonly bytes: number;
  readonly sha256: string;
}

/** Aggregate figures over all repositories. */
export interface JudgeTotals {
  readonly retrieval: {
    readonly total: number;
    readonly fileAt1: number;
    readonly fileAt3: number;
    readonly spanAt3: number;
    readonly lineAt3: number;
    readonly recallAt3: number;
    readonly fileRecallAt3: number;
    readonly lineRecallAt3: number;
  };
  readonly quiz: { readonly total: number; readonly covered: number; readonly coverage: number };
  readonly judge: {
    readonly stepsJudged: number;
    readonly overallMean: number;
    readonly repeatRange: number;
    readonly checkPassRate: number;
    readonly dimensions: Readonly<Record<ScoredDimension | 'overall', number>>;
  };
  readonly faithfulness: {
    readonly citations: number;
    readonly resolved: number;
    readonly rate: number;
  };
  readonly persona: {
    readonly pairs: number;
    readonly wins: number;
    readonly losses: number;
    readonly ties: number;
    readonly identical: number;
    readonly winRate: number;
    readonly winRateDecided: number;
  };
}

/** One gate from the plan, compared against what was measured. */
export interface JudgeGate {
  readonly id: string;
  readonly target: number;
  readonly comparator: '>=' | '<=';
  readonly actual: number;
  readonly pass: boolean;
}

/** The complete record `--out` writes and `--check` re-derives. */
export interface JudgeRecord {
  readonly version: string;
  readonly corpus: CorpusBlock;
  readonly definitions: Readonly<Record<string, string>>;
  readonly repositories: readonly RepoPart[];
  readonly totals: JudgeTotals;
  readonly gates: readonly JudgeGate[];
}

/** The plan's §4.2 gates, in the order the record prints them. */
export const JUDGE_GATES: readonly {
  readonly id: string;
  readonly target: number;
  readonly comparator: '>=' | '<=';
}[] = [
  { id: 'citation-recall@3', target: 0.9, comparator: '>=' },
  { id: 'quiz-coverage', target: 1, comparator: '>=' },
  { id: 'judge-mean', target: 4, comparator: '>=' },
  { id: 'judge-repeat-range', target: 0.3, comparator: '<=' },
  { id: 'faithfulness', target: 1, comparator: '>=' },
  { id: 'persona-win-rate', target: 0.6, comparator: '>=' },
];

function sum<T>(items: readonly T[], value: (item: T) => number): number {
  return items.reduce((total, item) => total + value(item), 0);
}

/** Sum the per-repository parts and compare each figure with the plan's gate. */
export function aggregateRecord(
  corpus: CorpusBlock,
  repositories: readonly RepoPart[],
): JudgeRecord {
  const sorted = [...repositories].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const totalQuestions = sum(sorted, (repo) => repo.retrieval.total);
  const fileAt1 = sum(sorted, (repo) => repo.retrieval.fileAt1);
  const fileAt3 = sum(sorted, (repo) => repo.retrieval.fileAt3);
  const spanAt3 = sum(sorted, (repo) => repo.retrieval.spanAt3);
  const lineAt3 = sum(sorted, (repo) => repo.retrieval.lineAt3);

  const quizTotal = sum(sorted, (repo) => repo.quiz.total);
  const quizCovered = sum(sorted, (repo) => repo.quiz.covered);

  const stepsJudged = sum(sorted, (repo) => repo.judge.stepsJudged);
  const dimensionSums = {} as Record<ScoredDimension | 'overall', number>;
  for (const dimension of [
    'correctness',
    'completeness',
    'clarity',
    'terminology',
    'brevity',
    'overall',
  ] as const) {
    dimensionSums[dimension] = sum(sorted, (repo) => repo.judge.dimensionSums[dimension]);
  }
  const dimensions = {} as Record<ScoredDimension | 'overall', number>;
  for (const dimension of Object.keys(dimensionSums) as (ScoredDimension | 'overall')[]) {
    dimensions[dimension] =
      stepsJudged === 0 ? 0 : round(dimensionSums[dimension] / stepsJudged, 4);
  }
  const repeatRange = sorted.reduce((max, repo) => Math.max(max, repo.judge.repeatRange), 0);
  const checksPassed = sum(sorted, (repo) => repo.judge.checksPassed);
  const checksTotal = sum(sorted, (repo) => repo.judge.checksTotal);

  const citations = sum(sorted, (repo) => repo.faithfulness.citations);
  const resolved = sum(sorted, (repo) => repo.faithfulness.resolved);

  const pairs = sum(sorted, (repo) => repo.persona.pairs);
  const wins = sum(sorted, (repo) => repo.persona.wins);
  const losses = sum(sorted, (repo) => repo.persona.losses);
  const ties = sum(sorted, (repo) => repo.persona.ties);
  const identical = sum(sorted, (repo) => repo.persona.identical);

  const totals: JudgeTotals = {
    retrieval: {
      total: totalQuestions,
      fileAt1,
      fileAt3,
      spanAt3,
      lineAt3,
      recallAt3: ratio(spanAt3, totalQuestions),
      fileRecallAt3: ratio(fileAt3, totalQuestions),
      lineRecallAt3: ratio(lineAt3, totalQuestions),
    },
    quiz: {
      total: quizTotal,
      covered: quizCovered,
      coverage: ratio(quizCovered, quizTotal),
    },
    judge: {
      stepsJudged,
      overallMean: dimensions.overall,
      repeatRange: round(repeatRange, 4),
      checkPassRate: ratio(checksPassed, checksTotal),
      dimensions,
    },
    faithfulness: { citations, resolved, rate: ratio(resolved, citations) },
    persona: {
      pairs,
      wins,
      losses,
      ties,
      identical,
      winRate: ratio(wins, pairs),
      winRateDecided: ratio(wins, wins + losses),
    },
  };

  const actualById: Readonly<Record<string, number>> = {
    'citation-recall@3': totals.retrieval.recallAt3,
    'quiz-coverage': totals.quiz.coverage,
    'judge-mean': totals.judge.overallMean,
    'judge-repeat-range': totals.judge.repeatRange,
    faithfulness: totals.faithfulness.rate,
    'persona-win-rate': totals.persona.winRate,
  };
  const gates: JudgeGate[] = JUDGE_GATES.map((gate) => {
    const actual = actualById[gate.id] as number;
    const pass = gate.comparator === '>=' ? actual >= gate.target : actual <= gate.target;
    return { id: gate.id, target: gate.target, comparator: gate.comparator, actual, pass };
  });

  return {
    version: JUDGE_RECORD_VERSION,
    corpus,
    definitions: JUDGE_DEFINITIONS,
    repositories: sorted,
    totals,
    gates,
  };
}

/** Serialise the record the one way `--out` writes and `--check` re-derives. */
export function renderRecord(record: JudgeRecord): string {
  return `${JSON.stringify(record, null, 2)}\n`;
}

/** One human line summarising the record, printed when `--json` is not asked for. */
export function formatSummary(record: JudgeRecord): string {
  const totals = record.totals;
  const gates = record.gates
    .map((gate) => `${gate.id}=${String(gate.actual)} ${gate.pass ? 'PASS' : 'FAIL'}`)
    .join(', ');
  return (
    `LEARN-JUDGE ${String(totals.retrieval.total)} questions recall@3=${String(totals.retrieval.recallAt3)} ` +
    `(file ${String(totals.retrieval.fileRecallAt3)}) quiz=${String(totals.quiz.covered)}/${String(totals.quiz.total)} ` +
    `judge=${String(totals.judge.overallMean)} persona=${String(totals.persona.winRate)} | ${gates}\n`
  );
}

/** `true` when every gate passed — used only for the human exit banner, never to alter the record. */
export function allGatesPass(record: JudgeRecord): boolean {
  return record.gates.every((gate) => gate.pass);
}
