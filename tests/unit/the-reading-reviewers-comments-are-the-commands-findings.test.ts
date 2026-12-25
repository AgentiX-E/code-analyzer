/**
 * **The reading reviewer's comments are the command's findings, translated once and decided by the same four-way rule**
 * (R-347, capability #9: the reviewer that reads the repository runs as a command).
 *
 * The end-to-end case proves the command reaches the reviewer. This unit suite holds the two functions that turn the
 * reviewer's comments into what the command prints: `agentFindings` keeps the quote as evidence, maps the suggestion
 * and marks what lies inside the diff; `decisionFor` gives the merge recommendation the lanes' rule gives, so a caller
 * who switches `--agent` does not also switch the meaning of "mergeable".
 */
import { describe, expect, it } from 'vitest';

import { agentFindings, decisionFor } from '../../packages/cli/src/commands/pr-review.js';

import type { ReviewComment } from '@code-analyzer/shared';

function commentOf(overrides: Partial<ReviewComment> = {}): ReviewComment {
  return {
    path: 'src/limit.ts',
    content:
      'The new guard cannot fire: `bound` is already clamped below.\n\nMove the check before the clamp.',
    existingCode: 'if (bound > 1000) {',
    startLine: 6,
    endLine: 8,
    category: 'bug',
    severity: 'high',
    filtered: false,
    id: 'agent-7',
    createdAt: '2026-12-25T00:00:00.000Z',
    ...overrides,
  };
}

describe('the reading reviewer’s comments are the command’s findings', () => {
  it('keeps the first line as the title and the quoted code as the evidence', () => {
    const findings = agentFindings([commentOf()], () => true);
    expect(findings).toHaveLength(1);
    const finding = findings[0]!;
    expect(finding.id).toBe('agent-7');
    expect(finding.file).toBe('src/limit.ts');
    expect(finding.line).toBe(6);
    expect(finding.endLine).toBe(8);
    expect(finding.severity).toBe('high');
    expect(finding.category).toBe('bug');
    expect(finding.lens).toBe('agent');
    expect(finding.source).toBe('agent');
    expect(finding.title).toBe('The new guard cannot fire: `bound` is already clamped below.');
    expect(finding.description).toBe(commentOf().content);
    expect(finding.snippet).toBe('if (bound > 1000) {');
    expect(finding.confidence).toBe('high');
    expect(finding.autoFixable).toBe(false);
    expect(finding.inDiff).toBe(true);
  });

  it('maps a suggestion to both suggestion fields and names a comment with no text', () => {
    const findings = agentFindings(
      [
        commentOf({
          id: 'agent-8',
          content: '   \n',
          suggestionCode: 'if (bound > 1000 && limit) {',
        }),
      ],
      () => false,
    );
    const finding = findings[0]!;
    expect(finding.title).toBe('Finding on src/limit.ts');
    expect(finding.description).toBe('   \n');
    expect(finding.suggestion).toBe('if (bound > 1000 && limit) {');
    expect(finding.fixSuggestion).toBe('if (bound > 1000 && limit) {');
    expect(finding.autoFixable).toBe(true);
    expect(finding.inDiff).toBe(false);
  });

  it('carries the agreement count only when the arm recorded one, and asks the diff per line', () => {
    const seen: Array<[string, number]> = [];
    const findings = agentFindings(
      [commentOf(), commentOf({ id: 'agent-9', agreement: 2, startLine: 2 })],
      (file, line) => {
        seen.push([file, line]);
        return line >= 5;
      },
    );
    expect('agreement' in findings[0]!).toBe(false);
    expect(findings[1]?.agreement).toBe(2);
    expect(seen).toEqual([
      ['src/limit.ts', 6],
      ['src/limit.ts', 2],
    ]);
    expect(findings[0]?.inDiff).toBe(true);
    expect(findings[1]?.inDiff).toBe(false);
  });

  it('gives the same four-way merge decision the lanes give', () => {
    const approve = decisionFor([]);
    expect(approve).toMatchObject({
      canMerge: true,
      recommendation: 'approve',
      reason: 'No issues found. Safe to merge.',
      blockingCount: 0,
      requiredCorrections: [],
    });

    const withOne = decisionFor(agentFindings([commentOf()], () => true));
    expect(withOne).toMatchObject({ canMerge: true, recommendation: 'approve-with-comments' });
    expect(withOne.reason).toBe('1 high-severity finding(s) should be reviewed.');
    const oneMedium = decisionFor(
      agentFindings([commentOf({ id: 'agent-m', severity: 'medium' })], () => true),
    );
    expect(oneMedium).toMatchObject({
      canMerge: true,
      recommendation: 'approve-with-comments',
      reason: '1 finding(s) — review recommended.',
    });

    const fourHigh = agentFindings(
      [1, 2, 3, 4].map((at) => commentOf({ id: `agent-high-${String(at)}` })),
      () => true,
    );
    expect(decisionFor(fourHigh)).toMatchObject({
      canMerge: true,
      recommendation: 'request-changes',
      blockingCount: 0,
    });

    const critical = decisionFor(
      agentFindings([commentOf({ id: 'agent-c', severity: 'critical' })], () => true),
    );
    expect(critical).toMatchObject({ canMerge: false, recommendation: 'block', blockingCount: 1 });
    expect(critical.requiredCorrections[0]).toBe(
      '[agent] src/limit.ts:6 — The new guard cannot fire: `bound` is already clamped below.',
    );
  });
});
