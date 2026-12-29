// @code-analyzer/web — the graph-backed review behind the PR Review tab
//
// **Every field the panel shows comes from `review_pr`.** The panel used to take a props-shaped object nothing
// ever handed it, so the tab could only say "No PR selected" while the server already held a review tool that
// answers from the indexed graph: high-complexity symbols, high-degree exported targets, recommendations and a
// merge recommendation. This module calls that tool and normalizes what it returns; a reply that is not a review
// (transport failure, non-JSON, or an error without a summary) is `null` so the panel states that it did not answer.

import { callToolJson } from './tool-call';

export interface PrReviewFinding {
  title: string;
  description: string;
  filePath: string;
  severity: string;
  category: string;
}

export interface PrReviewSummary {
  overallScore: number;
  riskLevel: string;
  totalFindings: number;
  criticalFindings: number;
  highFindings: number;
  mediumFindings: number;
  lowFindings: number;
  mergeRecommendation: string;
}

export interface PrReviewReport {
  projectId: string;
  prNumber: string;
  summary: PrReviewSummary;
  findings: PrReviewFinding[];
  recommendations: string[];
  reviewMethod: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function prNumberText(value: unknown): string {
  if (typeof value === 'string' && value.length > 0) return value;
  if (typeof value === 'number') return String(value);
  return 'N/A';
}

function normalizeSummary(value: unknown): PrReviewSummary {
  const record = isRecord(value) ? value : {};
  return {
    overallScore: numberOr(record['overallScore'], 0),
    riskLevel: stringOr(record['riskLevel'], 'unknown'),
    totalFindings: numberOr(record['totalFindings'], 0),
    criticalFindings: numberOr(record['criticalFindings'], 0),
    highFindings: numberOr(record['highFindings'], 0),
    mediumFindings: numberOr(record['mediumFindings'], 0),
    lowFindings: numberOr(record['lowFindings'], 0),
    mergeRecommendation: stringOr(record['mergeRecommendation'], 'review-manually'),
  };
}

function normalizeFinding(entry: unknown): PrReviewFinding | null {
  if (!isRecord(entry)) return null;
  const title = stringOr(entry['title'], '');
  if (title === '') return null;
  return {
    title,
    description: stringOr(entry['description'], stringOr(entry['message'], '')),
    filePath: stringOr(entry['filePath'], stringOr(entry['path'], '')),
    severity: stringOr(entry['severity'], 'info'),
    category: stringOr(entry['type'], stringOr(entry['category'], '')),
  };
}

/**
 * Ask the server to review one project's graph (optionally against a unified diff).
 *
 * Returns `null` when the tool did not answer or did not return a review, never a throw: the panel has an
 * explicit "the review did not answer" state and distinguishes it from a clean review.
 */
export async function fetchPrReview(
  projectId: string,
  diff?: string,
): Promise<PrReviewReport | null> {
  const args: Record<string, unknown> =
    diff === undefined || diff === '' ? { projectId } : { projectId, diff };
  const data = await callToolJson<Record<string, unknown>>('review_pr', args);
  if (data === null) return null;
  if (data['summary'] === undefined && !Array.isArray(data['findings'])) return null;

  const findings: PrReviewFinding[] = [];
  if (Array.isArray(data['findings'])) {
    for (const entry of data['findings']) {
      const finding = normalizeFinding(entry);
      if (finding !== null) findings.push(finding);
    }
  }
  const recommendations: string[] = [];
  if (Array.isArray(data['recommendations'])) {
    for (const entry of data['recommendations']) {
      if (typeof entry === 'string' && entry.length > 0) recommendations.push(entry);
    }
  }
  return {
    projectId: stringOr(data['projectId'], projectId),
    prNumber: prNumberText(data['prNumber']),
    summary: normalizeSummary(data['summary']),
    findings,
    recommendations,
    reviewMethod: stringOr(data['reviewMethod'], 'Graph review'),
  };
}
