// @code-analyzer/intelligence — Review precedent learning and reuse (R-272)
//
// **The story.** On PR #1 Alice made a mistake and Bob explained the standard in a review comment — "`forEach(async …)`
// is fire-and-forget; use `await Promise.all(...map(...))`". Alice fixed it and the PR merged. Days later Carol opens
// PR #2 with the same defect. The standard already exists in the team's history; this module turns that comment into
// a structured precedent and applies it to the new change with the same direction and the same wording.
//
// **What it borrows.** CodeRabbit Learnings and Greptile Memory are both productised versions of "a resolved review
// comment becomes a repository rule"; LAURA (ASE 2025) shows review exemplars retrieved from history raise the rate of
// fully-correct comments, and the retrieval-augmented review study (MDPI Applied Sciences 2026) reports +13.2 points
// over zero-shot when three historical comments accompany the review. The difference here is that extraction and
// matching are deterministic: a defect shape is a regex over the added line, the direction is a sentence selected by
// explicit cues, and every field is stored with its provenance, so replaying the same change gives the same comment at
// zero model cost. Only comments whose outcome was accepted, resolved or closed become precedents; rejected and open
// threads are refused and reported, never silently applied.

import { codeTokens, parsePrFilePatches } from './pr-coordination.js';

import type {
  PrecedentOutcome,
  PrecedentReport,
  PrecedentSuggestion,
  PullRequestChange,
  ReviewPrecedent,
} from '@code-analyzer/shared';

/** One review comment as a pull-request host returns it, before normalisation. */
export interface PrecedentCommentInput {
  readonly id?: string | number;
  readonly repo: string;
  readonly prNumber: number;
  readonly sourceAuthor: string;
  readonly commenter: string;
  readonly path: string;
  readonly line?: number | null;
  readonly body: string;
  readonly createdAt: string;
  readonly outcome: PrecedentOutcome;
}

/** Input for applying stored precedents to a new pull request. */
export interface ApplyPrecedentsInput {
  readonly repo: string;
  readonly prNumber: number;
  readonly change: PullRequestChange;
  readonly precedents: readonly ReviewPrecedent[];
  /** Minimum score a matched span needs to become a suggestion (default: 0.6). */
  readonly minScore?: number;
}

interface DefectShape {
  readonly category: string;
  readonly detect: RegExp;
  readonly pattern: string;
  readonly anchorKeywords: readonly string[];
}

/**
 * Defect shapes recognised from a comment's prose.
 *
 * **Why a catalogue and not inferred syntax.** A comment quotes a fragment of code, and turning an arbitrary prose
 * fragment into a regex would either over-match (every `(` becomes a pattern) or throw on escaping. Each entry is a
 * reviewed matcher for a named defect class with the exact line pattern it flags; a comment outside the catalogue
 * still yields a precedent, with `pattern: null`, and is matched by keyword overlap alone.
 */
const DEFECT_SHAPES: readonly DefectShape[] = [
  {
    category: 'async-fire-and-forget',
    detect: /forEach\s*\(\s*async\b/i,
    pattern: String.raw`\.forEach\(\s*async\b`,
    anchorKeywords: ['async', 'await', 'foreach', 'promise', 'rejection'],
  },
  {
    category: 'swallowed-error',
    detect:
      /(?:empty catch|swallow(?:ed|ing)?\s+(?:the\s+)?error|silent(?:ly)?\s+(?:drop|discard)s?)/i,
    pattern: String.raw`catch\s*(?:\([^)]*\))?\s*\{\s*\}`,
    anchorKeywords: ['catch', 'error', 'logging', 'swallow'],
  },
];

const SYMBOL_STOPWORDS = new Set([
  'false',
  'main',
  'master',
  'null',
  'number',
  'string',
  'true',
  'undefined',
]);

const DIRECTION_CUES = /(replace with|same fix|apply the same pattern|correct pattern)/i;

/** Strip markdown emphasis and a leading priority tag such as `[Blocking]` from one line. */
function plain(line: string): string {
  return line
    .replace(/\*\*/g, '')
    .replace(/^\s*\[[^\]]+\]\s*/, '')
    .trim();
}

/** Sentences of a comment, in order, with markdown emphasis removed. */
function sentencesOf(body: string): string[] {
  return body
    .split('\n')
    .flatMap((line) => line.split(/(?<=[.!?])\s+/))
    .map(plain)
    .filter((sentence) => sentence.length > 0);
}

function standardOf(body: string): string {
  const first = sentencesOf(body)[0];
  return first ?? 'A prior review flagged this pattern.';
}

function directionOf(body: string): string {
  const directed = sentencesOf(body).filter((sentence) => DIRECTION_CUES.test(sentence));
  if (directed.length > 0) return directed.join(' ');
  return 'Apply the reviewed standard before merging.';
}

function symbolOf(body: string): string | null {
  for (const match of body.matchAll(/`([A-Za-z_$][\w$]{2,})`/g)) {
    const candidate = match[1]!;
    if (!SYMBOL_STOPWORDS.has(candidate.toLowerCase()) && /[A-Z_]/.test(candidate)) {
      return candidate;
    }
  }
  return null;
}

function shapeOf(body: string): DefectShape | null {
  for (const shape of DEFECT_SHAPES) {
    if (shape.detect.test(body)) return shape;
  }
  return null;
}

function keywordsOf(body: string, shape: DefectShape | null): string[] {
  const anchors = shape?.anchorKeywords ?? [];
  const seen = new Set<string>(anchors);
  const rest = [...new Set(codeTokens(body))].filter((token) => !seen.has(token)).sort();
  return [...anchors, ...rest].slice(0, 24);
}

/** Turn one historical review comment into the structured standard it states. */
export function extractReviewPrecedent(input: PrecedentCommentInput): ReviewPrecedent {
  const shape = shapeOf(input.body);
  const line = typeof input.line === 'number' ? input.line : null;
  const id =
    input.id !== undefined
      ? String(input.id)
      : `${input.repo}#${input.prNumber}:${input.path}:${line ?? 0}:${input.commenter}`;
  return {
    id,
    repo: input.repo,
    prNumber: input.prNumber,
    sourceAuthor: input.sourceAuthor,
    commenter: input.commenter,
    path: input.path,
    startLine: line,
    endLine: line,
    symbol: symbolOf(input.body),
    category: shape?.category ?? 'general',
    standard: standardOf(input.body),
    direction: directionOf(input.body),
    comment: input.body,
    pattern: shape?.pattern ?? null,
    keywords: keywordsOf(input.body, shape),
    outcome: input.outcome,
    createdAt: input.createdAt,
  };
}

/** Extract precedents from a batch of comments, preserving input order. */
export function learnReviewPrecedents(
  comments: readonly PrecedentCommentInput[],
): ReviewPrecedent[] {
  return comments.map(extractReviewPrecedent);
}

type CompiledPattern =
  { readonly ok: true; readonly regex: RegExp | null } | { readonly ok: false };

function compilePattern(pattern: string | null): CompiledPattern {
  if (pattern === null) return { ok: true, regex: null };
  try {
    return { ok: true, regex: new RegExp(pattern) };
  } catch {
    return { ok: false };
  }
}

function severityOf(precedent: ReviewPrecedent): 'high' | 'medium' | 'low' {
  if (/\[(?:blocking|critical|high)\]|\bblocking\b/i.test(precedent.comment)) return 'high';
  if (/\[(?:minor|low)\]|\bminor\b/i.test(precedent.comment)) return 'low';
  return 'medium';
}

function priorLocationOf(precedent: ReviewPrecedent): string {
  if (precedent.startLine === null) return precedent.path;
  const end = precedent.endLine;
  if (end !== null && end !== precedent.startLine) {
    return `${precedent.path}:${precedent.startLine}-${end}`;
  }
  return `${precedent.path}:${precedent.startLine}`;
}

function snippetOf(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > 120 ? `${trimmed.slice(0, 119)}…` : trimmed;
}

interface MatchedLine {
  readonly line: number;
  readonly text: string;
  readonly overlap: number;
}

function clustersOf(matches: readonly MatchedLine[]): MatchedLine[][] {
  const clusters: MatchedLine[][] = [];
  for (const match of matches) {
    const previous = clusters.at(-1);
    if (previous !== undefined && match.line === previous.at(-1)!.line + 1) {
      previous.push(match);
    } else {
      clusters.push([match]);
    }
  }
  return clusters;
}

/**
 * Apply stored precedents to a new pull request's added lines.
 *
 * **A suggestion is only emitted when the change matches.** Rejected and open precedents, precedents from another
 * repository and precedents with an uncompilable pattern are refused with a reason; a precedent that matched nothing
 * is reported as unmatched. The comment carries the prior commenter, location, standard and direction verbatim so the
 * new author reads the same guidance that resolved the earlier pull request.
 */
export function applyReviewPrecedents(input: ApplyPrecedentsInput): PrecedentReport {
  const minScore = input.minScore ?? 0.6;
  const parsedFiles = parsePrFilePatches(input.change.files);
  const suggestions: PrecedentSuggestion[] = [];
  const skipped: { readonly precedentId: string; readonly reason: string }[] = [];
  let considered = 0;

  for (const precedent of input.precedents) {
    if (precedent.repo.toLowerCase() !== input.repo.toLowerCase()) {
      skipped.push({ precedentId: precedent.id, reason: 'different repository' });
      continue;
    }
    if (precedent.outcome === 'rejected' || precedent.outcome === 'open') {
      skipped.push({
        precedentId: precedent.id,
        reason: `outcome ${precedent.outcome} is not applied`,
      });
      continue;
    }
    considered += 1;
    const compiled = compilePattern(precedent.pattern);
    if (!compiled.ok) {
      skipped.push({ precedentId: precedent.id, reason: 'invalid pattern' });
      continue;
    }

    let emitted = 0;
    for (const file of parsedFiles) {
      const matches: MatchedLine[] = [];
      for (const added of file.added) {
        const tokens = new Set(codeTokens(added.text));
        const overlap = precedent.keywords.filter((keyword) => tokens.has(keyword)).length;
        const byPattern = compiled.regex !== null && compiled.regex.test(added.text);
        if (compiled.regex !== null) {
          if (!byPattern) continue;
        } else if (overlap < 2) {
          continue;
        }
        const score =
          compiled.regex !== null
            ? Math.round((0.8 + Math.min(0.15, 0.03 * overlap)) * 100) / 100
            : Math.round(Math.min(0.85, 0.45 + 0.1 * overlap) * 100) / 100;
        if (score < minScore) continue;
        matches.push({ line: added.line, text: added.text, overlap });
      }

      for (const cluster of clustersOf(matches)) {
        const first = cluster[0]!;
        const last = cluster.at(-1)!;
        const location =
          last.line > first.line
            ? `${file.path}:${first.line}-${last.line}`
            : `${file.path}:${first.line}`;
        const shared = precedent.keywords
          .filter((keyword) => new Set(codeTokens(first.text)).has(keyword))
          .sort();
        const overlapMax = Math.max(...cluster.map((entry) => entry.overlap));
        const score =
          Math.round(
            (compiled.regex !== null
              ? 0.8 + Math.min(0.15, 0.03 * overlapMax)
              : Math.min(0.85, 0.45 + 0.1 * overlapMax)) * 100,
          ) / 100;
        const comment =
          `@${precedent.commenter} flagged this on PR #${precedent.prNumber} (${priorLocationOf(precedent)}): ` +
          `${precedent.standard} ${precedent.direction} Applies here at ${location}: \`${snippetOf(first.text)}\`.`;
        suggestions.push({
          path: file.path,
          startLine: first.line,
          endLine: last.line,
          category: precedent.category,
          standard: precedent.standard,
          pattern: precedent.pattern,
          severity: severityOf(precedent),
          comment,
          score,
          confidence: score,
          evidence: [
            compiled.regex !== null
              ? `${location} matches pattern ${precedent.pattern}`
              : `${location} shares keywords ${shared.join(', ')}`,
            `shared keywords: ${shared.join(', ') || 'none'}`,
          ],
          precedent,
        });
        emitted += 1;
      }
    }
    if (emitted === 0) {
      skipped.push({ precedentId: precedent.id, reason: 'no added line matched this precedent' });
    }
  }

  suggestions.sort(
    (a, b) =>
      a.path.localeCompare(b.path) ||
      a.startLine - b.startLine ||
      a.precedent.id.localeCompare(b.precedent.id),
  );
  skipped.sort((a, b) => a.precedentId.localeCompare(b.precedentId));
  return {
    repo: input.repo,
    prNumber: input.prNumber,
    suggestions,
    skipped,
    considered,
  };
}
