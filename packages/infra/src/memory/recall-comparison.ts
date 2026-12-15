// @code-analyzer — the arithmetic that compares a product retriever with an official baseline on recall-eval.
//
// recall-eval's `score.py` defines a hit as a list of message references and a question's `gold` as the list of
// references that answer it. `rank` is the zero-based position of the first hit, among the first K, that names
// a gold reference; a question is found when any rank exists. The metrics below reproduce score.py exactly
// (K = 8, MRR divided by every question, median reply size over every hit line) so that two arms can be scored
// by one rule. This is deterministic, calls no model and opens no network.

/** The number of hits recall-eval scores, matching `score.K`. */
export const RECALL_K = 8;

/** One message reference, the shape `score.py` calls `is_ref`. */
export interface MessageRef {
  readonly session_id: string;
  readonly message: number;
}

/** A question and the messages that answer it. */
export interface Question {
  readonly id: string;
  readonly gold: readonly MessageRef[];
}

/** One question's hits in score.py's on-disk shape. */
export interface HitLine {
  readonly id: string;
  readonly hits: readonly (readonly MessageRef[])[];
  readonly chars: number;
}

/** The quantities score.py prints for one arm. */
export interface ArmMetrics {
  readonly questions: number;
  readonly hitAt1: number;
  readonly hitAt5: number;
  readonly foundAt8: number;
  readonly mrr: number;
  readonly replyCharsMedian: number;
}

/** One set's side-by-side result for the product arm and the official baseline arm. */
export interface ArmComparison {
  readonly set: string;
  readonly ours: ArmMetrics;
  readonly official: ArmMetrics;
  readonly deltaFoundAt8: number;
  readonly winner: 'ours' | 'official' | 'tie';
}

function sameRef(a: MessageRef, b: MessageRef): boolean {
  return a.session_id === b.session_id && a.message === b.message;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] as number)
    : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

/**
 * The first rank within the first K hits whose references include any gold message, or null when none does.
 * Mirrors score.py's `rank`: a hit may carry more than one message; a gold hit counts at its hit position.
 */
export function rankOf(
  hits: readonly (readonly MessageRef[])[],
  gold: readonly MessageRef[],
  k: number = RECALL_K,
): number | null {
  for (let index = 0; index < Math.min(hits.length, k); index += 1) {
    const hit = hits[index] as readonly MessageRef[];
    if (gold.some((wanted) => hit.some((candidate) => sameRef(candidate, wanted)))) return index;
  }
  return null;
}

/** Validate the hits file against the questions, the way score.py's load_hits and load_questions do. */
function indexHits(
  questions: readonly Question[],
  lines: readonly HitLine[],
): Map<string, HitLine> {
  const known = new Set(questions.map((question) => question.id));
  const indexed = new Map<string, HitLine>();
  for (const line of lines) {
    if (!known.has(line.id)) throw new Error(`${line.id} is not a question`);
    if (indexed.has(line.id)) throw new Error(`${line.id} appears twice`);
    indexed.set(line.id, line);
  }
  for (const question of questions) {
    if (!indexed.has(question.id)) throw new Error(`${question.id} has no hits line`);
  }
  return indexed;
}

/** score.py's per-arm quantities over a complete set of questions and hits. */
export function armMetrics(
  questions: readonly Question[],
  lines: readonly HitLine[],
  k: number = RECALL_K,
): ArmMetrics {
  const indexed = indexHits(questions, lines);
  const ranks = questions.map((question) =>
    rankOf(indexed.get(question.id)!.hits, question.gold, k),
  );
  const found = ranks.filter((rank): rank is number => rank !== null);
  const reciprocal = found.reduce((sum, rank) => sum + 1 / (rank + 1), 0);
  return {
    questions: questions.length,
    hitAt1: found.filter((rank) => rank < 1).length,
    hitAt5: found.filter((rank) => rank < 5).length,
    foundAt8: found.length,
    mrr: ranks.length === 0 ? 0 : reciprocal / ranks.length,
    replyCharsMedian: median(questions.map((question) => indexed.get(question.id)!.chars)),
  };
}

/** Compare two arms over the same questions; winner is found@K, broken by MRR. */
export function compareArms(
  set: string,
  questions: readonly Question[],
  ours: readonly HitLine[],
  official: readonly HitLine[],
): ArmComparison {
  const oursMetrics = armMetrics(questions, ours);
  const officialMetrics = armMetrics(questions, official);
  let winner: ArmComparison['winner'] = 'tie';
  if (oursMetrics.foundAt8 > officialMetrics.foundAt8) winner = 'ours';
  else if (officialMetrics.foundAt8 > oursMetrics.foundAt8) winner = 'official';
  else if (oursMetrics.mrr > officialMetrics.mrr) winner = 'ours';
  else if (officialMetrics.mrr > oursMetrics.mrr) winner = 'official';
  return {
    set,
    ours: oursMetrics,
    official: officialMetrics,
    deltaFoundAt8: oursMetrics.foundAt8 - officialMetrics.foundAt8,
    winner,
  };
}

/** Render the side-by-side result as the markdown table printed into the workflow summary. */
export function renderComparisonTable(rows: readonly ArmComparison[]): string {
  const lines = [
    '| set | questions | ours found@8 | official BM25 found@8 | delta | winner |',
    '| --- | ---: | ---: | ---: | ---: | --- |',
  ];
  for (const row of rows) {
    lines.push(
      `| ${row.set} | ${row.ours.questions} | ${row.ours.foundAt8} | ${row.official.foundAt8} | ${row.deltaFoundAt8 >= 0 ? '+' : ''}${row.deltaFoundAt8} | ${row.winner} |`,
    );
  }
  return lines.join('\n');
}
