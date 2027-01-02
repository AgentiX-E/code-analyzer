// @code-analyzer — the deterministic judge over the teaching output
//
// **A judge that cannot fail measures nothing.** The teach-and-draw plan (S14) asks for a six-dimension judge over the
// teaching corpus, reproducible at temperature 0 and costing ¥0. A model judge is the plan's S19 arm; this module is
// the mechanical judge the S14 harness runs: every check below is a predicate over text that is already on disk, so
// the same input yields the same score on every machine, three repeats have a range of zero, and a wrong answer is
// explainable by the check that failed rather than by a number nobody can open.
//
// The six dimensions are the CodeClarity rubric's (Correctness, Completeness, Clarity, Terminology, Brevity, Overall):
//
//   correctness    the citations resolve to the fact pack and to real lines; numbers and capability verbs are backed
//   completeness   the answer states the subject, its kind, its location, its degree and what it connects to
//   clarity        sentences are short, no placeholder leaks, backticks balance, no sentence is repeated
//   terminology    every backticked identifier and path comes from the pack, the kind word precedes the subject
//   brevity        at most 60 words, at most three sentences, one paragraph, at most three neighbours named
//   overall        the mean of the five dimensions above, rounded to two decimals
//
// Each dimension has five checks and scores `1 + 4 * passed / 5`, so an answer that fails every check scores 1.0 and
// one that passes every check scores 5.0. **Ties in the persona comparison go to the generic answer**, because a
// persona that cannot beat the default has not earned the win.

import { createHash } from 'node:crypto';

import {
  CAPABILITY_VERBS,
  plainQuoted,
  quoteName,
  type FactPack,
} from '../../packages/intelligence/src/learn/prose.js';

/** The six dimensions, in the order the record prints them. */
export const JUDGE_DIMENSIONS = [
  'correctness',
  'completeness',
  'clarity',
  'terminology',
  'brevity',
  'overall',
] as const;

/** One of the six CodeClarity dimensions. */
export type JudgeDimension = (typeof JUDGE_DIMENSIONS)[number];

/** The five scored dimensions; `overall` is their mean and carries no checks of its own. */
export const SCORED_DIMENSIONS = [
  'correctness',
  'completeness',
  'clarity',
  'terminology',
  'brevity',
] as const;

/** One scored dimension. */
export type ScoredDimension = (typeof SCORED_DIMENSIONS)[number];

/** A single mechanical predicate and whether it held. */
export interface JudgeCheck {
  readonly id: string;
  readonly dimension: ScoredDimension;
  readonly pass: boolean;
}

/** How many checks each dimension owns; the score formula reads it. */
export const CHECKS_PER_DIMENSION = 5;

/**
 * Labels whose citation points at a container rather than a declaration: the line is the start of the file or the
 * block, so the name need not appear on it. A declaration must name itself on the line it cites.
 */
export const CONTAINER_LABELS: readonly string[] = [
  'File',
  'Module',
  'Config',
  'Community',
  'Process',
  'Event',
  'DataSource',
  'Folder',
  'Directory',
  'Project',
];

export const MAX_SENTENCE_WORDS = 32;
export const MAX_TOTAL_WORDS = 60;
export const MAX_SENTENCES = 3;

/** A citation as prose writes it: a backticked path followed by `line N`. */
export interface ProseCitation {
  readonly filePath: string;
  readonly line: number;
}

/** The text parsed once so every check reads the same parse. */
export interface ParsedProse {
  readonly sentences: readonly string[];
  readonly words: readonly string[];
  readonly citations: readonly ProseCitation[];
  readonly backticked: readonly string[];
}

const CITATION_PATTERN = /`([^`]+)`\s+line\s+(\d+)/g;
const BACKTICK_PATTERN = /`([^`]*)`/g;
const PATH_PATTERN =
  /[A-Za-z0-9_./-]+\.(?:tsx?|jsx?|mjs|cjs|py|java|kt|kts|go|rs|rb|php|cs|cpp|cc|hpp|h|c|swift|json|ya?ml|toml|md|xml|sql)\b/g;
const NUMBER_PATTERN = /\d+(?:\.\d+)?/g;
const PLACEHOLDER_PATTERN = /\b(?:undefined|NaN|null)\b|\[object Object\]/;
const COUNTS_PATTERN = /(\d+)\s+inbound\s+and\s+(\d+)\s+outbound/;

/**
 * Split text into trimmed sentences on terminal punctuation **outside backticked spans**: a node named `1. Correction`
 * is one name, not the end of a sentence and the start of another.
 */
export function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  let current = '';
  let inBacktick = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] as string;
    if (char === '`') inBacktick = !inBacktick;
    current += char;
    const terminal = char === '.' || char === '!' || char === '?';
    const followedBySpace = index + 1 < text.length && /\s/.test(text[index + 1] as string);
    if (!inBacktick && terminal && followedBySpace) {
      const trimmed = current.trim();
      if (trimmed.length > 0) sentences.push(trimmed);
      current = '';
    }
  }
  const tail = current.trim();
  if (tail.length > 0) sentences.push(tail);
  return sentences;
}

/** Parse the answer once: sentences, words, citations and backticked tokens. */
export function parseProse(text: string): ParsedProse {
  const citations: ProseCitation[] = [];
  for (const match of text.matchAll(CITATION_PATTERN)) {
    const filePath = match[1] as string;
    const line = Number(match[2]);
    if (Number.isInteger(line) && line > 0) citations.push({ filePath, line });
  }
  const backticked: string[] = [];
  for (const match of text.matchAll(BACKTICK_PATTERN)) backticked.push(match[1] as string);
  return {
    sentences: splitSentences(text),
    words: text.split(/\s+/).filter((word) => word.length > 0),
    citations,
    backticked,
  };
}

function pathTokens(text: string): string[] {
  return [...text.matchAll(PATH_PATTERN)].map((match) => match[0]);
}

function numberTokens(text: string): string[] {
  const stripped = text.replace(BACKTICK_PATTERN, ' ').replace(PATH_PATTERN, ' ');
  return [...stripped.matchAll(NUMBER_PATTERN)].map((match) => match[0]);
}

function citationMatchesPack(citation: ProseCitation, pack: FactPack): boolean {
  return pack.facts.some(
    (fact) => fact.filePath === citation.filePath && fact.line === citation.line,
  );
}

function unsupportedCapability(text: string, pack: FactPack): string | null {
  const lower = text.toLowerCase();
  for (const verb of CAPABILITY_VERBS) {
    const pattern = new RegExp(`\\b${verb}\\b`);
    if (!pattern.test(lower)) continue;
    if (!pack.evidenceLines.some((line) => pattern.test(line.toLowerCase()))) return verb;
  }
  return null;
}

/** One line of the checkout, or `null` when the file or line does not exist. */
export type LineReader = (filePath: string, line: number) => string | null;

/** Everything the judge reads: the fact pack, the rendered answer and a reader over the checkout. */
export interface JudgeInput {
  readonly pack: FactPack;
  readonly prose: string;
  readonly readLine: LineReader;
}

/** What faithfulness counted: citations written, and citations that resolved to a fact in the pack. */
export interface Faithfulness {
  readonly citations: number;
  readonly resolved: number;
  readonly rate: number;
}

/** The judge's verdict on one answer. */
export interface JudgeVerdict {
  readonly dimensions: Readonly<Record<JudgeDimension, number>>;
  readonly checks: readonly JudgeCheck[];
  readonly passed: number;
  readonly total: number;
  readonly faithfulness: Faithfulness;
}

/** A score rounded to `digits` decimals, with negative zero normalised. */
export function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** `numerator / denominator`, or 0 when nothing was in the denominator. */
export function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : round(numerator / denominator, 4);
}

/** The arithmetic mean of a list, or 0 for an empty list. */
export function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Score one dimension from its five checks: 1 + 4 * passed / total, two decimals. */
export function dimensionScore(checks: readonly JudgeCheck[], dimension: ScoredDimension): number {
  const own = checks.filter((check) => check.dimension === dimension);
  const passed = own.filter((check) => check.pass).length;
  return round(1 + (4 * passed) / CHECKS_PER_DIMENSION, 2);
}

/** The verdict for one rendered answer. */
export function judgeAnswer(input: JudgeInput): JudgeVerdict {
  const { pack, prose, readLine } = input;
  const parsed = parseProse(prose);
  const checks: JudgeCheck[] = [];
  const add = (dimension: ScoredDimension, id: string, pass: boolean): void => {
    checks.push({ id, dimension, pass });
  };

  // correctness — citations true on disk, numbers in the pack, capability verbs backed.
  const resolvedCitations = parsed.citations.filter((citation) =>
    citationMatchesPack(citation, pack),
  );
  add(
    'correctness',
    'c.citation-resolves',
    parsed.citations.length > 0 && resolvedCitations.length === parsed.citations.length,
  );
  const lineTexts = parsed.citations.map((citation) => readLine(citation.filePath, citation.line));
  add(
    'correctness',
    'c.line-exists',
    parsed.citations.length > 0 && lineTexts.every((line) => line !== null),
  );
  const symbolFacts = parsed.citations
    .map((citation) => ({
      citation,
      fact: pack.facts.find(
        (candidate) => candidate.filePath === citation.filePath && candidate.line === citation.line,
      ),
    }))
    .filter((entry) => entry.fact?.symbol !== undefined);
  const container = CONTAINER_LABELS.includes(pack.kind);
  add(
    'correctness',
    'c.anchor-on-line',
    parsed.citations.length > 0 &&
      (container ||
        (symbolFacts.length > 0 &&
          symbolFacts.every(({ citation, fact }) => {
            const line = readLine(citation.filePath, citation.line);
            return line !== null && line.includes(fact?.symbol as string);
          }))) &&
      parsed.citations.every((citation) => {
        const line = readLine(citation.filePath, citation.line);
        return line !== null && line.trim().length > 0;
      }),
  );
  const allowedNumbers = new Set(pack.numbers.map((value) => String(value)));
  add(
    'correctness',
    'c.numbers-in-pack',
    numberTokens(prose).every((token) => allowedNumbers.has(token)),
  );
  add('correctness', 'c.capability-supported', unsupportedCapability(prose, pack) === null);

  // completeness — subject, kind, location, degree and what it connects to.
  add('completeness', 'm.subject-named', prose.includes(plainQuoted(pack.subject)));
  add('completeness', 'm.kind-stated', prose.toLowerCase().includes(pack.kind.toLowerCase()));
  add(
    'completeness',
    'm.location-stated',
    pack.filePath === null
      ? prose.includes('no line evidence')
      : prose.includes(plainQuoted(pack.filePath)),
  );
  const counts = COUNTS_PATTERN.exec(prose);
  add(
    'completeness',
    'm.counts-stated',
    counts !== null && Number(counts[1]) === pack.fanIn && Number(counts[2]) === pack.fanOut,
  );
  const distinctNeighbours = [...new Set(pack.neighbors)];
  // **Count the quoted tokens, not the names they could belong to**: two neighbours that share a long prefix clip to
  // the same display form, and one token then "named" both. A token list of three is three neighbours to a reader.
  const neighbourTokens = new Set(
    parsed.backticked.filter((token) =>
      distinctNeighbours.some((name) => token === plainQuoted(name) || token === quoteName(name)),
    ),
  );
  // **The subject's own quoted token is not a neighbour it cites**, even when a connected node happens to share its
  // name (`index.ts` importing `index.js` in the same directory is the common case): the token was already written
  // for the subject, so counting it again invents a fourth name in a sentence that lists three.
  const selfTokens = new Set([
    plainQuoted(pack.subject),
    quoteName(pack.subject),
    ...(pack.filePath === null ? [] : [plainQuoted(pack.filePath), quoteName(pack.filePath)]),
  ]);
  const namedNeighbours = [...neighbourTokens].filter((token) => !selfTokens.has(token)).length;
  add(
    'completeness',
    'm.neighbours-or-zero',
    pack.neighbors.length > 0
      ? namedNeighbours > 0
      : prose.includes(`${String(pack.fanIn)} inbound and ${String(pack.fanOut)} outbound edges.`),
  );

  // clarity — short sentences, no placeholders, balanced backticks, no repetition.
  add('clarity', 'l.has-sentence', parsed.sentences.length > 0);
  add(
    'clarity',
    'l.sentence-length',
    parsed.sentences.length > 0 &&
      parsed.sentences.every((sentence) => sentence.split(/\s+/).length <= MAX_SENTENCE_WORDS),
  );
  add('clarity', 'l.no-placeholder', !PLACEHOLDER_PATTERN.test(prose));
  add(
    'clarity',
    'l.backticks-balanced',
    (prose.split('`').length - 1) % 2 === 0 && !prose.includes('``'),
  );
  add(
    'clarity',
    'l.no-duplicate-sentence',
    new Set(parsed.sentences.map((sentence) => sentence.toLowerCase())).size ===
      parsed.sentences.length,
  );

  // terminology — identifiers and paths come from the pack; the kind word precedes the subject.
  const allowedIdentifiers = new Set(pack.identifiers.map(plainQuoted));
  const quotedIdentifiers = new Set(pack.identifiers.map(quoteName));
  const namedIdentifiers = parsed.backticked.filter((token) => token.length > 0);
  add(
    'terminology',
    't.identifiers-in-pack',
    namedIdentifiers.every((token) => {
      const bare = token.replace(/\(\)$/, '');
      return allowedIdentifiers.has(bare) || quotedIdentifiers.has(bare);
    }),
  );
  const kindBeforeSubject = new RegExp(
    `\\b${escapeRegExp(pack.kind)}\\s+\`${escapeRegExp(plainQuoted(pack.subject))}\``,
    'i',
  );
  add('terminology', 't.kind-before-subject', kindBeforeSubject.test(prose));
  const paths = pathTokens(prose);
  add(
    'terminology',
    't.relative-paths',
    paths.every(
      (path) =>
        !path.startsWith('/') &&
        !path.includes('\\') &&
        !path.split('/').includes('..') &&
        !path.includes('..\\'),
    ),
  );
  add('terminology', 't.subject-in-backticks', prose.includes(`\`${plainQuoted(pack.subject)}\``));
  add(
    'terminology',
    't.paths-in-pack',
    paths.every((path) => allowedIdentifiers.has(path)),
  );

  // brevity — a reader can finish it in one screen.
  add('brevity', 'b.word-budget', parsed.words.length <= MAX_TOTAL_WORDS);
  add('brevity', 'b.sentence-budget', parsed.sentences.length <= MAX_SENTENCES);
  add('brevity', 'b.single-paragraph', !prose.includes('\n'));
  add('brevity', 'b.at-most-three-neighbours', namedNeighbours <= 3);
  add('brevity', 'b.citations-bounded', parsed.citations.length <= 2);

  const dimensions = {} as Record<JudgeDimension, number>;
  for (const dimension of SCORED_DIMENSIONS) {
    dimensions[dimension] = dimensionScore(checks, dimension);
  }
  dimensions.overall = round(mean(SCORED_DIMENSIONS.map((dim) => dimensions[dim])), 2);

  const resolved = parsed.citations.filter((citation) =>
    citationMatchesPack(citation, pack),
  ).length;
  return {
    dimensions,
    checks,
    passed: checks.filter((check) => check.pass).length,
    total: checks.length,
    faithfulness: {
      citations: parsed.citations.length,
      resolved,
      rate: ratio(resolved, parsed.citations.length),
    },
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The persona plan fields the fit rubric reads. */
export interface PersonaPlanLike {
  readonly minSteps: number;
  readonly maxSteps: number;
  readonly labels: readonly string[];
}

/** What a step is judged on against a persona plan. */
export interface PersonaFitInput {
  readonly plan: PersonaPlanLike;
  readonly label: string;
  readonly order: number;
  readonly facts: readonly { readonly filePath: string; readonly line: number }[];
  readonly whyHere: string;
  readonly prose: string;
  readonly readLine: LineReader;
}

/** One persona-fit predicate. */
export interface FitCheck {
  readonly id: string;
  readonly pass: boolean;
}

/** The persona-fit score: `passed / total` over four checks. */
export interface PersonaFit {
  readonly checks: readonly FitCheck[];
  readonly passed: number;
  readonly total: number;
  readonly score: number;
}

/** Score one step against one persona plan with four mechanical checks. */
export function personaFit(input: PersonaFitInput): PersonaFit {
  const checks: FitCheck[] = [
    { id: 'p.label-in-plan', pass: input.plan.labels.includes(input.label) },
    {
      id: 'p.within-budget',
      pass: input.order >= 1 && input.order <= input.plan.maxSteps,
    },
    {
      id: 'p.citations-resolve',
      pass:
        input.facts.length > 0 &&
        input.facts.every((fact) => input.readLine(fact.filePath, fact.line) !== null),
    },
    {
      id: 'p.states-connectivity',
      pass:
        COUNTS_PATTERN.test(input.prose) ||
        (input.whyHere.includes('fan-in') && input.whyHere.includes('fan-out')),
    },
  ];
  const passed = checks.filter((check) => check.pass).length;
  return { checks, passed, total: checks.length, score: ratio(passed, checks.length) };
}

/** Which arm the blinded judge sees first, derived from the pair key so it is reproducible. */
export function blindOrder(key: string): 'persona-first' | 'generic-first' {
  const digest = createHash('sha256').update(key).digest();
  return ((digest[0] as number) & 1) === 0 ? 'persona-first' : 'generic-first';
}

/** The outcome of one blinded pair. */
export interface PairVerdict {
  readonly key: string;
  readonly order: 'persona-first' | 'generic-first';
  readonly blindedWinner: 'a' | 'b' | 'tie';
  readonly winner: 'persona' | 'generic' | 'tie';
}

/** Adjudicate one pair of fits under the blinding; a tie goes to the generic answer. */
export function decidePair(key: string, persona: PersonaFit, generic: PersonaFit): PairVerdict {
  const order = blindOrder(key);
  const a = order === 'persona-first' ? persona : generic;
  const b = order === 'persona-first' ? generic : persona;
  const blindedWinner: 'a' | 'b' | 'tie' =
    a.score > b.score ? 'a' : b.score > a.score ? 'b' : 'tie';
  if (blindedWinner === 'tie') return { key, order, blindedWinner, winner: 'tie' };
  const winner = (blindedWinner === 'a') === (order === 'persona-first') ? 'persona' : 'generic';
  return { key, order, blindedWinner, winner };
}

/** One retrieved span, relative to the checkout root. */
export interface RetrievedSpan {
  readonly filePath: string;
  readonly startLine: number;
  readonly endLine: number;
}

/** The gold line a citation question asks for. */
export interface GoldLocation {
  readonly filePath: string;
  readonly line: number;
}

/** Whether the top results put the gold answer in the file, in a containing span, or on the line. */
export interface RetrievalOutcome {
  readonly fileAt1: boolean;
  readonly fileAt3: boolean;
  readonly spanAt3: boolean;
  readonly lineAt3: boolean;
}

/** Score one retrieval result list against its gold location. */
export function retrievalOutcome(
  top: readonly RetrievedSpan[],
  gold: GoldLocation,
): RetrievalOutcome {
  const top3 = top.slice(0, 3);
  const sameFile = top3.filter((span) => span.filePath === gold.filePath);
  return {
    fileAt1: top[0]?.filePath === gold.filePath,
    fileAt3: sameFile.length > 0,
    spanAt3: sameFile.some((span) => span.startLine <= gold.line && gold.line <= span.endLine),
    lineAt3: sameFile.some((span) => span.startLine === gold.line),
  };
}
